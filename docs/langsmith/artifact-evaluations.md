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
    V --> J[Raven blind and quality judges]
    V --> P[Raven trajectory judge]
    D --> S[artifactEvaluations record]
    J --> S
    P --> S
    S --> U[Admin evaluations]
    S --> L[LangSmith feedback]
```

- `requestCompletedArtifactEvaluation` handles terminal diagram quiz job updates. `requestExternalDiagramQuizEvaluation` observes quizzes generated inline through the external API when their persisted generation status becomes terminal. The API records its origin in the existing pending quiz write. Stable job/rubric and record/rubric identifiers deduplicate Firestore deliveries and historical backfills.
- `enqueueRequestedArtifactEvaluation` enqueues newly created requests only. `processArtifactEvaluation` transactionally claims a request and uses a bounded lease, so concurrent deliveries cannot update each other's results.
- `reconcileArtifactEvaluationsSchedule` recovers requests whose original enqueue failed, whose worker lease expired, or whose daily request allowance deferred processing. It also retries pending or failed LangSmith feedback using the persisted evaluation result and a separate four-attempt publication limit.
- Artifact content and original source are read from Firestore and LangSmith. If a historical trace is unavailable, the current source is used where accessible and the evaluation is recorded as partial. Source and final quiz fingerprints identify the evaluated versions. The actual source documents and Mermaid strings remain in their existing systems.
- The worker applies the existing production gate functions to an in-memory copy. It also detects exact duplicate options and noninteger keys. The v2 blind solver uses a stable ID for each question and receives shuffled choices with the key and hint withheld. Answers citing a different question are excluded and the run is marked partial. A separate rubric evaluates grounding, uniqueness, hints, visual clues in the Mermaid code and instruction adherence. The trajectory rubric covers repair, critic behavior and terminal handling. No generation route is invoked by the evaluator.
- Missing evidence or model disagreements lead to administrative review. Deterministic blockers receive a blocker verdict. The generator's persisted status remains independent from evaluation status and human review.

## Administration

Open **AI → Evaluations** in the admin app. Settings contain an automatic evaluation switch (off by default), an independent Raven model, an evaluation request limit per UTC day and an optional extension of retention for evaluated LangSmith traces. The worker reserves the number of planned requests before making calls. A request that would exceed the daily allowance is deferred for the following UTC day. The queue runs at one concurrent dispatch with its own retry configuration.

The dashboard lists the latest 500 evaluation records, with date, model and outcome filters, per-model metrics, daily key-agreement trends, gate issues and pagination. Stored quiz coverage counts all eligible currently stored quizzes within the date and model selection, including quizzes with no evaluation request. Key agreement measures agreement between the blind solver and stored keys. A quiz-level pass means all evaluated questions agree, the deterministic gates have no blockers and the semantic findings have no outstanding concern. Human-review labels remain separate from automated scores.

Use **Evaluate existing quizzes** to queue a backfill of saved diagram quizzes with no evaluation record for the current rubric, including older artifacts with missing generation status. Earlier results remain visible in history, and dashboard aggregates use the current rubric. Re-evaluation creates a separate versioned record and retains prior results. The detail page contains overview, per-question results and lazy Mermaid previews, trajectory evidence and evaluation history. It highlights an artifact whose content fingerprint differs from the evaluated version. Human review can record both a quiz disposition and individual question judgments for calibration.

## Storage and credentials

- `artifactEvaluations/{evaluationId}` contains request state, generation outcome, rubric/model, quiz/source fingerprints, evidence references, judge answers, gate failures and human reviews.
- `artifactEvaluationUsage/{utcDate}` tracks reserved evaluator requests.
- `adminSettings/artifactEvaluationSettings` stores the feature switch, model, daily request limit and retention selection.

These paths deny client SDK reads and writes. All admin access uses authenticated server-side data functions. Generation metadata and the saved quiz are read-only for evaluation code. The evaluator uses a dedicated OpenRouter credential and does not charge learner credits or use a generation-model route.

Before deploying the new Functions, provision the separate Secret Manager secret `ARTIFACT_EVALUATION_OPENROUTER_API_KEY` with an OpenRouter key for the evaluator. `LANGSMITH_API_KEY` is already used by StudyForge and is bound to the evaluation worker for trace reads and feedback. For local emulation, put both in `functions/.secret.local`. Never enable the evaluation switch until the worker is configured.

The new Firebase Functions are `requestCompletedArtifactEvaluation`, `requestExternalDiagramQuizEvaluation`, `enqueueRequestedArtifactEvaluation`, `processArtifactEvaluation`, and `reconcileArtifactEvaluationsSchedule`. Deploy Firestore rules and these functions together with the admin application using the existing release workflow. The default disabled flag allows staging the release independently of enabling evaluation traffic.

Raven evaluates Mermaid source and its process trace. Admin renders diagrams for human inspection. Automated pixel-level rendering/vision grading and an independently calibrated human-labeled regression dataset remain follow-up improvements.

## Verification

```bash
NX_DAEMON=false NX_ISOLATE_PLUGINS=false yarn nx run artifacts:test-evaluation --nxIgnoreCycles
NX_DAEMON=false NX_ISOLATE_PLUGINS=false yarn nx run functions:typecheck
NX_DAEMON=false NX_ISOLATE_PLUGINS=false yarn nx run admin:typecheck
NX_DAEMON=false NX_ISOLATE_PLUGINS=false yarn nx run functions:build
NX_DAEMON=false NX_ISOLATE_PLUGINS=false yarn nx run admin:build --nxIgnoreCycles
```
