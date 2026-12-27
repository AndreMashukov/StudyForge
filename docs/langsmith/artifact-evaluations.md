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
    V --> F[Rubric reviewer with cited findings]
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
- The worker runs the production gates on an in-memory copy. Learners see one option at a time, so any two options that look almost the same count as duplicates. They need at least two different visible labels, or arrows that connect different boxes. Node IDs, box order, shapes, colours, line thickness and layout direction do not count. Duplicates fail "Answer uniqueness". An option fails "Visual balance" (gate `cutLabels`) if a label that not all four options share is cut on screen (more than 28 characters), because the part that makes it right or wrong may be hidden. The generation pipeline uses the same gates and sends such options back for repair. Raven solves shuffled questions by stable ID, with the key and hint withheld. A response citing another question is excluded and the run is marked partial.
- Rubric v5 uses an independently configurable OpenRouter chat model to return per-question findings. NVIDIA Nemotron 3.5 Super VL's free route is the default. The worker checks cited Mermaid text, lesson text, and effective instructions before accepting failures. Lesson quotes are matched against the whole lesson, ignoring quote-mark style, backticks and the stray spaces that HTML conversion leaves before punctuation. A quote joined with "..." is accepted only if it leaves out whole sentences or Mermaid messages, because leaving out words such as "not" would change its meaning. The full original passage is stored as the excerpt. The critic in the generation pipeline uses the same quote check. The rubric distinguishes explicit support, inference, and unsupported claims. Missing or mismatched evidence is inconclusive, and each inconclusive question is stored with its reason and any quote that could not be matched. The worker associates confirmed rubric findings with the final critic pass and stores those as critic misses.
- Deterministic blockers receive a blocker verdict. Key disagreements, supported failures, and incomplete evidence appear under Needs review. The evaluator uses its own queue and never invokes the generation route.

## Administration

Open **AI → Evaluations** in the admin app. Settings contain an automatic evaluation switch (off by default), an independent Raven blind-answer model, a rubric reviewer model ID, a request limit per UTC day that counts both models and an optional extension of retention for evaluated LangSmith traces. Set the rubric reviewer model to any OpenRouter chat model ID that supports JSON output. Paid model IDs use the evaluator account's credits. Each evaluation records both configured models when first claimed and reuses them on ordinary retries. Budget-deferred evaluations pick up the current model settings when they resume. A manual re-evaluation uses the current settings. The worker reserves the number of planned requests before making calls. A request that would exceed the daily allowance is deferred for the following UTC day. The queue runs at one concurrent dispatch with its own retry configuration.

The dashboard lists the latest 500 evaluation records, with date, model and outcome filters, per-model metrics, daily key-agreement trends, gate issues and pagination. Stored quiz coverage counts all eligible currently stored quizzes within the date and model selection, including quizzes with no evaluation request. Key agreement measures agreement between the blind solver and stored keys. A quiz-level pass means all evaluated questions agree, the deterministic gates have no blockers and the semantic findings have no outstanding concern. Human-review labels remain separate from automated scores.

Use **Evaluate existing quizzes** to queue a backfill of saved diagram quizzes with no evaluation record for the current rubric, including older artifacts with missing generation status. Earlier results remain visible in history, and dashboard aggregates use the current rubric. Re-evaluation creates a separate versioned record and retains prior results. The detail page shows key agreement, answer uniqueness, visual balance, and critic misses separately. Expand a finding to compare the cited option text, the source or instruction, and the explanation. An inconclusive check lists the affected questions with the reason and any rejected quote. Evaluations saved before reasons were recorded show that none was saved; evaluate again to get one. The Questions tab shows grounding and renders full diagrams on demand. The detail page shows the measured critic time and rounds. It highlights an artifact whose content fingerprint differs from the evaluated version. Human review can record both a quiz disposition and individual question judgments for calibration.

## Storage and credentials

- `artifactEvaluations/{evaluationId}` contains request state, generation outcome, rubric/model, quiz/source fingerprints, evidence references, reviewed excerpts, judge answers, gate failures and human reviews.
- `artifactEvaluationUsage/{utcDate}` tracks reserved evaluator requests.
- `adminSettings/artifactEvaluationSettings` stores the feature switch, blind-answer and rubric model IDs, daily request limit and retention selection.

These paths deny client SDK reads and writes. All admin access uses authenticated server-side data functions. Generation metadata and the saved quiz are read-only for evaluation code. The evaluator uses a dedicated OpenRouter credential and does not charge learner credits or use a generation-model route.

Before deploying the new Functions, provision the separate Secret Manager secret `ARTIFACT_EVALUATION_OPENROUTER_API_KEY` with an OpenRouter key for the evaluator. `LANGSMITH_API_KEY` is already used by StudyForge and is bound to the evaluation worker for trace reads and feedback. For local emulation, put both in `functions/.secret.local`. Never enable the evaluation switch until the worker is configured.

The new Firebase Functions are `requestCompletedArtifactEvaluation`, `requestExternalDiagramQuizEvaluation`, `enqueueRequestedArtifactEvaluation`, `processArtifactEvaluation`, and `reconcileArtifactEvaluationsSchedule`. Deploy Firestore rules and these functions together with the admin application using the existing release workflow. The default disabled flag allows staging the release independently of enabling evaluation traffic.

The judges work from Mermaid source and the process trace. Admin renders diagrams for human inspection.

## Regression checks

The TCP and Tzivia cases cover correctly grounded handshake and teardown answers, the zero-window throwaway distractor and icon imbalance, an out-of-phase teardown distractor, and equivalent association options with reversed arrows. Replay the same saved quizzes under each rubric for a fair comparison. Compare confirmed defects, false positives, and inconclusive findings against human review. Use the critic round counts and durations from the generation traces to compare generation configurations. Check both median and slow runs before promoting a new model. The saved quiz hash links repeated evaluations of the same version.

## Verification

```bash
NX_DAEMON=false NX_ISOLATE_PLUGINS=false yarn nx run artifacts:test-evaluation --nxIgnoreCycles
NX_DAEMON=false NX_ISOLATE_PLUGINS=false yarn nx run functions:typecheck
NX_DAEMON=false NX_ISOLATE_PLUGINS=false yarn nx run admin:typecheck
NX_DAEMON=false NX_ISOLATE_PLUGINS=false yarn nx run functions:build
NX_DAEMON=false NX_ISOLATE_PLUGINS=false yarn nx run admin:build --nxIgnoreCycles
```
