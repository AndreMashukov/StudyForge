# Artifact evaluations

Diagram quiz evaluation runs after generation reaches `completed` or `failed`. The learner-facing artifact and generation job are already terminal when the asynchronous evaluation starts. Evaluation has its own queue, collection, provider credential, model, daily request limit and retry policy.

## Workflow

```mermaid
flowchart LR
    G[Existing generation worker] --> T[Terminal generationJobs update]
    T --> A[Completed artifact available to learner]
    T -. Firestore event .-> R[Create evaluation request]
    R --> Q[Cloud Tasks processArtifactEvaluation]
    Q --> V[Read quiz and trace]
    V --> D[Existing deterministic gates on a copy]
    V --> J[Raven blind answer judge]
    V --> F[Rubric reviewer]
    V --> P[Raven trajectory judge]
    D --> S[artifactEvaluations record]
    J --> S
    F --> S
    P --> S
    S --> U[Admin evaluations]
    S --> L[LangSmith feedback]
```

- `requestCompletedArtifactEvaluation` handles terminal diagram quiz job updates. The external API uses the same queue. `requestExternalDiagramQuizEvaluation` handles terminal writes from the legacy inline path. Stable job/rubric and record/rubric identifiers deduplicate Firestore deliveries and historical backfills.
- `enqueueRequestedArtifactEvaluation` enqueues newly created requests only. `processArtifactEvaluation` transactionally claims a request and uses a bounded lease, so concurrent deliveries cannot update each other's results.
- `reconcileArtifactEvaluationsSchedule` recovers requests whose original enqueue failed, whose worker lease expired, or whose daily request allowance deferred processing. It also retries pending or failed LangSmith feedback using the persisted evaluation result and a separate four-attempt publication limit.
- Artifact content and original source are read from Firestore and LangSmith. If a historical trace is unavailable, the current source is used where accessible and the evaluation is recorded as partial. Source and final quiz fingerprints identify the evaluated versions. Results store bounded, validated excerpts for review.
- The worker runs the production gates on an in-memory copy. Learners see one option at a time, so any two options that look almost the same count as duplicates. They need at least two different visible labels, or arrows that connect different boxes. Node IDs, box order, shapes, colours, line thickness and layout direction do not count. Duplicates fail "Answer uniqueness". An option fails "Visual balance" (gate `cutLabels`) if a label that not all four options share is cut on screen (more than 28 characters), because the part that makes it right or wrong may be hidden. The generation pipeline uses the same gates and sends such options back for repair. One more check runs in evaluations only: a question also fails "Visual balance" (warning `unevenLayout`) if its options are not all arranged alike. They count as different if they differ in direction, boxes per level, groups or loops, or in a sequence diagram in participants or messages. This is worked out from the arrows, so label length and colours do not count. It gives no blocker verdict. Generation leaves it out, because it would send almost every second question back for repair. On the 30 labeled `dev` questions of December 2026 it found all 12 visual problems, with 2 false alarms on the other 18. Claude made both the labels and the rule, so this shows that the two agree, not that learners notice the difference. Raven solves shuffled questions by stable ID, with the key and hint withheld. A response citing another question is excluded and the run is marked partial.
- Rubric v8 uses an independently configurable reviewer model. The default is the Jev decision model `typesafe/jev-1.16`, asked through the OpenRouter Decisions API. The worker sends it one question at a time, with the stored key, the hint, the lesson passages and the effective instructions, and asks of each check whether the question has that problem. A check fails from a 50% probability up. A finding states the probability: the model gives no reason or quote, so nothing is verified against the lesson and no source support is recorded. Without a hint the hint check passes. A check that lacks its instructions or lesson text is inconclusive. A question whose request fails is asked once more after two seconds, if the daily limit has room. If that fails too, the other questions keep their results, its checks are inconclusive and the evaluation is partial. If no question in a batch of up to 8 is answered, the evaluation is retried, as after any provider failure. The wording of the checks and the cut-off are in `libs/shared-types/src/diagram-quiz-rubric-wording.ts`. Change them only with a new [experiment](#experiments). The worker associates rubric findings with the final critic pass and stores those as critic misses.
- Jev's probabilities vary between identical requests, so a check near 50% can pass in one evaluation and fail in the next. Measured on the golden dataset with that wording (December 2026, labels made by Claude): four runs on the 15 `dev` questions found 15 to 19 of 28 labeled problems, with 3 to 6 false alarms on 77 checks that were fine, and one run on the 20 `test` questions found 15 of 27, with 7 false alarms on 113. The stored results of the chat reviewer that was the default before had found 1 of the 28 and none of the 27.
- Any reviewer model ID that does not name a Jev decision model is used as an OpenRouter chat model, which returns per-question findings. The worker checks cited Mermaid text, lesson text, and effective instructions before accepting failures. All quotes are compared without regard to quote-mark style, backticks and stray backslashes. Lesson quotes are matched against the whole lesson, also ignoring the stray spaces that HTML conversion leaves before punctuation. Only the quotes that a check needs have to match, and any other quote that does not match is left out of the finding. The rubric distinguishes explicit support, inference, and unsupported claims. Missing or mismatched evidence is inconclusive, and each inconclusive question is stored with its reason and any quote that could not be matched.
- A chat reviewer's lesson quote shortened with "..." is accepted if every part is in the lesson, in the same order. It may leave out whole sentences or Mermaid messages, the end of a sentence, or a phrase inside one. It is rejected if the missing words could change the meaning: words such as "not", "unless", "only" or "but", or the start of another claim, which would join what the lesson says about two things. These words are only known in English, so in other languages a quote may only leave out whole sentences. The full original passage is stored as the excerpt if it has at most 600 characters. The critic in the generation pipeline uses the same quote check.
- If a chat reviewer leaves checks unsettled, the worker asks it once more, for each batch of up to 8 questions, about those checks only. The second request includes each first answer and says what was wrong with it. The reviewer then completes the evidence or changes its verdict. A second answer counts only if it settles the check. Checks that lack a lesson or instructions are not asked again. If the second request fails, or the daily request limit is reached, the first answers stand.
- Deterministic blockers receive a blocker verdict. Key disagreements, failed checks and incomplete evidence appear under Needs review. The evaluator uses its own queue and never invokes the generation route.

## Administration

Open **AI → Evaluations** in the admin app. Settings contain an automatic evaluation switch (off by default), an independent Raven blind-answer model, a rubric reviewer model ID, a request limit per UTC day that counts both models and an optional extension of retention for evaluated LangSmith traces. Set the rubric reviewer model to a Jev decision model ID such as `typesafe/jev-1.16`, or to any OpenRouter chat model ID that supports JSON output. A saved setting keeps its model when the default changes. Paid model IDs use the evaluator account's credits. Each evaluation records both configured models when first claimed and reuses them on ordinary retries. Budget-deferred evaluations pick up the current model settings when they resume. A manual re-evaluation uses the current settings. The worker reserves the number of planned requests before making calls. A request that would exceed the daily allowance is deferred for the following UTC day. With a decision model, a 5-question quiz takes 7 requests: one for the trace, one for the blind answers and one per question, plus one for each question that is asked again. With a chat reviewer, a quiz with up to 8 questions takes 3 requests, or 4 if the reviewer is asked again about unsettled checks. The queue runs at one concurrent dispatch with its own retry configuration.

The dashboard lists the latest 500 evaluation records, with date, model and outcome filters, per-model metrics, daily key-agreement trends, gate issues and pagination. Stored quiz coverage counts all eligible currently stored quizzes within the date and model selection, including quizzes with no evaluation request. Key agreement measures agreement between the blind solver and stored keys. A quiz-level pass means all evaluated questions agree, the deterministic gates have no blockers and the semantic findings have no outstanding concern. Human-review labels remain separate from automated scores.

**Usable questions** is the main measure of generation quality. It is the share of requested questions that pass all six checks: no gate blocker, key agreement, source grounding, answer uniqueness, distractor quality and visual balance, which includes the warning `unevenLayout`. Every question counts the same whatever its source document, so one rate covers any mix of documents. Longer documents tend to score lower, so compare models on similar documents, and check how many questions are behind each rate.

- A question **fails** if any check fails. It is **inconclusive** if no check fails but at least one could not be settled, for example because the reviewer's quote was not found in the lesson. Only a question that passes everything is usable. If the inconclusive questions could be settled, the rate would fall between the usable share and the usable plus inconclusive share.
- A generator is asked for at least 5 questions (exactly 5, or 5 to 8 with the Gemini prompt). Missing questions count as failed, so a failed generation scores 0 of 5. Any extra questions count too.
- Instruction adherence, hints, pedagogy and human reviews are not part of the rate.
- The rate is worked out from stored results with the current rubric only. Earlier rubrics show a dash.
- Every evaluation stores the outcome of each check for each question in `result.questionChecks`, and the rate uses those outcomes. It does not use the findings in `result.quality`, which are for display and stop at 12 per check.
- Evaluations saved before `questionChecks` existed only have the findings. If a check has 12 of them, others may have been dropped, so every question it does not name is inconclusive. Use **Evaluate again** to settle them.
- **Cost per usable question** divides the generation cost by the usable questions, using only evaluations with a recorded cost. The cost of failed generations counts.

Each evaluation also records what it took to generate the quiz. The list shows generation time, cost and total tokens. **Quality by generator** shows each model's cost per usable question, average cost and median time. The detail page adds the split between input, output and reasoning tokens and the number of model calls. The evaluator's own tokens and cost are listed separately under **Evaluation details**.

- **Time** runs from the start of the first attempt to the end of the evaluated one in the LangSmith trace. If the trace has expired, it runs from the creation of the quiz record to its completion, which includes time in the queue.
- **Tokens and cost** add up every provider call the generation job made, including retries and failed calls. A cost marked `≥` is a minimum, because some calls, such as timeouts, reported no usage.
- Cost is calculated from the stored tokens and rates, not copied from the ledger's `costUsd`. The ledger adds reasoning tokens to output tokens, which already include them for every provider except Gemini. The Provider costs page uses the ledger's figure, so it can show a higher cost for the same calls.
- A dash means the value was not recorded. Use **Evaluate again** to fill in evaluations saved before these fields existed. Quizzes generated before the ledger existed have no tokens or cost.

Use **Evaluate existing quizzes** to queue a backfill of saved diagram quizzes with no evaluation record for the current rubric, including older artifacts with missing generation status. Earlier results remain visible in history, and dashboard aggregates use the current rubric. Re-evaluation creates a separate versioned record and retains prior results. The detail page shows key agreement, answer uniqueness, visual balance, and critic misses separately. Expand a finding to compare the cited option text, the source or instruction, and the explanation. A finding from a decision model has only the probability. An inconclusive check shows how many questions passed, for example "4 of 5 passed, 1 inconclusive", and lists the others with the reason and any rejected quote. Evaluations saved before reasons were recorded show that none was saved; evaluate again to get one. The Questions tab shows grounding and renders full diagrams on demand. The detail page shows the measured critic time and rounds. It highlights an artifact whose content fingerprint differs from the evaluated version. Human review records a verdict on the whole quiz. Single questions are labeled for the [golden dataset](#golden-dataset).

## Golden dataset

The golden dataset holds labeled quiz questions. A label can come from a person or from a model, so a score means agreement with the labels. It shows how often the automatic reviewers are right, and it is the fixed test for any change to their prompts or models.

Open **AI → Evaluations → Golden dataset** and choose **Label next question**. The questions come from existing evaluations, which do not have to be repeated.

- The page shows the question with its diagrams, the lesson and the instructions, which are the learner's rules and anything they typed. The stored key and the automatic verdicts are left out until the label is saved, so that they cannot sway it. The link on an evaluation's Questions tab is handy for a single question, but there the verdicts are visible first.
- Quizzes with a reported problem come first, because problems are rarer than good questions. The questions of a quiz stay together, so a lesson has to be read only once.
- The labeler has to judge a question by the same lesson and instructions as the automatic reviewers. Every evaluation therefore stores a hash of the lesson's text (`result.lessonHash`) and the instructions word for word (`result.instructions`, without email addresses and credentials). The page shows those instructions, so it does not matter if a rule was edited later.
- A quiz cannot be labeled if the lesson or the quiz has changed since, if either was deleted, or if they are too long to be stored with a label. The queue leaves such quizzes out, and their pages say why. If the quiz has changed, evaluate it again. If the lesson has changed, that helps only once the generation trace is gone, because until then the reviewers get the original lesson from the trace.
- If a quiz was evaluated more than once, the queue uses its latest evaluation.

The labeler answers plain questions, such as "Which options are right, going by the lesson?". `deriveGoldenChecks` turns the answers into a pass or fail for each rubric check:

| Check                                              | Fails if                                           |
| -------------------------------------------------- | -------------------------------------------------- |
| `source_grounding`                                 | the stored key is not one of the right options     |
| `unique_answer`                                    | no option is right, or several are                 |
| `distractor_quality`                               | a wrong option is too easy to rule out             |
| `visual_clues`                                     | an option stands out by its looks                  |
| `instruction_adherence`, if there are instructions | the question goes against them                     |
| `hint_quality`, if there is a hint                 | the hint gives the answer away or misleads         |
| `pedagogical_quality`                              | the question is unclear or tests no useful concept |

A question whose right answer the labeler cannot tell stays out of the dataset. Aim for about 30 questions with the problem and 30 without it per check. The overview counts both.

Saving a label stores it with a copy of the question, the lesson and the instructions. `syncArtifactGoldenCase` then copies them, without any user IDs, to the private LangSmith dataset **Diagram Quiz: Golden Dataset**. The overview shows **Waiting** until that is done, and **Removing** after a label is removed. If LangSmith cannot be reached, the function keeps trying for 24 hours. After that, save or remove the label again.

- `inputs` has the question, the lesson as the text that the reviewers get, and the instructions. `outputs` has the labeler's answers and the resulting `checks`.
- `split` is `dev` or `test`. Tune prompts and models on `dev`, and use `test` only for the final check. [Experiments](#experiments) score reviewer models against either split. All questions about a lesson are in the same split, also if it was copied or edited, and a new lesson goes to the smaller split. If a quiz about several lessons connects both splits, everything connected moves to `dev`, because part of it may have been used for tuning already.
- Changing a label updates its example. The copies stay when the learner changes or deletes the quiz or the lesson.
- **Remove label** deletes the example, also from earlier versions of the dataset, and then the stored copy.
- The ID of an example is derived from the ID of its stored copy. LangSmith never frees the ID of a removed example, but an update brings the example back.

### Experiments

An experiment tries one rubric reviewer on every labeled question of a split and scores it against the labels. It never changes the live evaluations.

1. Open **AI → Evaluations → Golden dataset → Experiments** and choose **New experiment**. The live reviewer and its shipped wording are filled in.
2. Change the model, the wording of any check, or both, and start. It runs on `dev`, 5 times by default, because answers vary between identical requests.
3. Compare the scores with the baseline: the latest completed experiment on the same split with the live reviewer and the shipped wording, unless you pick another. If the lowest and highest runs overlap, the difference may be chance.
4. Choose **Confirm on test** to repeat a completed experiment on `test` with nothing changed. The page counts how many experiments have used `test`: the more there are, the less it proves.
5. To use the result, change the reviewer model in the evaluation settings, or ship the wording as a commit ([ADR 022](../adr/022-generation-settings-in-code.md)).

How it runs:

- The admin app writes `artifactExperiments/{id}`, and `enqueueRequestedArtifactExperiment` queues it. `processArtifactExperiment` reviews one quiz at a time, as the evaluation worker does, and saves the answers after each as a document in the `reviews` subcollection, because all of them together could outgrow one document. A repeated task only does what is missing. After 12 minutes it hands over to a new task. One experiment runs at a time.
- The labeled questions are fixed when the experiment begins. The answers are stored, not the scores, so a corrected label also corrects old experiments. For a decision model the probabilities are stored too, so the page can show other cut-offs.
- Questions without a usable answer are asked again on their own, up to four attempts in all, and then count as unanswered. A missing answer is neither a miss nor a pass, and an inconclusive one is a miss, but no false alarm.
- No further review starts once the reported cost reaches the spending limit. The cost of unusable replies counts, but a request that timed out reports none. Experiments do not count towards the daily request limit of the evaluations. With a `:free` model they may share OpenRouter's daily allowance for free models with the blind answer judge.
- An experiment fails if OpenRouter refuses the request (any 4xx except 429), if one full repetition brings no answer, or after four unexpected errors.
- Completed and stopped experiments are copied to the LangSmith dataset by a separate task. If LangSmith cannot be reached, `reconcileArtifactEvaluationsSchedule` tries again every hour for a day. It also picks up stuck experiments, even while automatic evaluations are off. LangSmith keeps the scores of the day, so they can differ from the page.
- The copy waits until LangSmith has the current label of every question that still has one. It only counts as done once LangSmith shows every answer with its scores, as the SDK merely logs what it could not send. `problems_found` and `false_alarm_rate` are calculated as on the page. LangSmith's own averages of the scores per question count every answer equally, so they can differ if answers are missing.

[`run-diagram-quiz-reviewers.ts`](../../scripts/langsmith-eval/README.md) runs on the same code. Use it for what the page does not offer: Raven as a rubric reviewer, `test` without a `dev` experiment, or the answers as a JSON file.

## Storage and credentials

- `artifactEvaluations/{evaluationId}` contains request state, generation outcome, generation time, tokens and cost, rubric/model, evaluator usage, quiz/source fingerprints, the instructions, evidence references, reviewed excerpts, judge answers, the outcome of each check for each question, gate failures and human reviews.
- `artifactEvaluationUsage/{utcDate}` tracks reserved evaluator requests.
- `artifactGoldenCases/{quizVersionHash}-{questionNumber}` holds a labeled question with a copy of its lesson and instructions. The hash covers the learner, the quiz record and the content of the quiz, so identical quizzes of two learners stay apart.
- `artifactExperiments/{experimentId}` holds the model, wording, limits, question IDs, answers, cost and status of an experiment, and the link to its copy in LangSmith.
- `users/{userId}/llmUsageEvents` is the provider cost ledger. The evaluator reads a generation's calls from it by job ID, or by record ID if there was no job. The first call names the generator of a failed generation, which has no saved quiz.
- `adminSettings/artifactEvaluationSettings` stores the feature switch, blind-answer and rubric model IDs, daily request limit and retention selection.

These paths deny client SDK reads and writes. All admin access uses authenticated server-side data functions. Generation metadata, the provider cost ledger and the saved quiz are read-only for evaluation code. The evaluator uses a dedicated OpenRouter credential and does not charge learner credits or use a generation-model route.

Before deploying the new Functions, provision the separate Secret Manager secret `ARTIFACT_EVALUATION_OPENROUTER_API_KEY` with an OpenRouter key for the evaluator. `LANGSMITH_API_KEY` is already used by StudyForge. It is bound to the evaluation worker for trace reads and feedback, to `syncArtifactGoldenCase`, and to `processArtifactExperiment`, which also uses the evaluator key. For local emulation, put both in `functions/.secret.local`. Never enable the evaluation switch until the worker is configured.

The new Firebase Functions are `requestCompletedArtifactEvaluation`, `requestExternalDiagramQuizEvaluation`, `enqueueRequestedArtifactEvaluation`, `processArtifactEvaluation`, `reconcileArtifactEvaluationsSchedule`, `syncArtifactGoldenCase`, `enqueueRequestedArtifactExperiment`, and `processArtifactExperiment`. Deploy Firestore rules and these functions together with the admin application using the existing release workflow. The default disabled flag allows staging the release independently of enabling evaluation traffic.

The judges work from Mermaid source and the process trace. Admin renders diagrams for human inspection.

## Regression checks

The TCP and Tzivia cases cover correctly grounded handshake and teardown answers, the zero-window throwaway distractor and icon imbalance, an out-of-phase teardown distractor, and equivalent association options with reversed arrows. Replay the same saved quizzes under each rubric for a fair comparison. Compare confirmed defects, false positives, and inconclusive findings against human review. Use the critic round counts and durations from the generation traces to compare generation configurations. Check both median and slow runs before promoting a new model. The saved quiz hash links repeated evaluations of the same version.

## Verification

```bash
NX_DAEMON=false NX_ISOLATE_PLUGINS=false yarn nx run evaluations:test --nxIgnoreCycles
NX_DAEMON=false NX_ISOLATE_PLUGINS=false yarn nx run functions:typecheck
NX_DAEMON=false NX_ISOLATE_PLUGINS=false yarn nx run admin:typecheck
NX_DAEMON=false NX_ISOLATE_PLUGINS=false yarn nx run functions:build
NX_DAEMON=false NX_ISOLATE_PLUGINS=false yarn nx run admin:build --nxIgnoreCycles
```
