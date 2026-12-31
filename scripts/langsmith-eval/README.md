# LangSmith eval scripts

Layout follows LangSmith's three pieces: **datasets**, **evaluators**, **run functions** (`targets`), then **experiments** that call `evaluate()`.

```
scripts/langsmith-eval/
  datasets/       labeled JSON + upload scripts
  evaluators/     one metric per function; hosted LLM-as-judge config
  targets/        how to produce outputs (search, live agent, replay)
  experiments/    evaluate() entrypoints
  shared/         env, constants, live HTTP client
```

## Commands

Final response (replay old traces):

```bash
npx tsx scripts/langsmith-eval/datasets/upload-final-response.ts
npx tsx scripts/langsmith-eval/experiments/run-final-response-replay.ts
```

Final response (live agent):

```bash
npx tsx scripts/langsmith-eval/experiments/run-final-response-live.ts
```

Platform knowledge (code + RAG LLM judges):

```bash
# Set LANGSMITH_EVAL_EMIT_RETRIEVED_TEXTS=true in functions/.env.local, rebuild functions.
npx tsx scripts/langsmith-eval/datasets/upload-platform-knowledge.ts
npx tsx --tsconfig tsconfig.base.json scripts/langsmith-eval/experiments/run-platform-knowledge-retrieval.ts
npx tsx --tsconfig tsconfig.base.json scripts/langsmith-eval/experiments/run-platform-knowledge-application.ts
```

Retrieval: `retrieval_recall` only. How that experiment works: [docs/langsmith/workspace-agent-platform-knowledge-retrieval.md](../../docs/langsmith/workspace-agent-platform-knowledge-retrieval.md). Application: `policy_facts` plus four RAG judges (`correctness`, `relevance`, `groundedness`, `retrieval_relevance`). Needs `TOGETHER_AI_API_KEY`.

Smoke: `LANGSMITH_EVAL_MAX_EXAMPLES=2`.

Diagram quiz rubric reviewers, against the [golden dataset](../../docs/langsmith/artifact-evaluations.md#golden-dataset). Tune on the `dev` split and use `--split test` once, at the end. The admin app runs the same [experiments](../../docs/langsmith/artifact-evaluations.md#experiments) without keys on your machine. Use this script for Raven as a rubric reviewer, `test` without a `dev` experiment, or the answers as a JSON file:

```bash
npx tsx --tsconfig tsconfig.base.json scripts/langsmith-eval/experiments/run-diagram-quiz-reviewers.ts \
  --model nvidia/nemotron-3.5-super-vl:free \
  --decision-model typesafe/jev-1.16 --decision-model langchain/raven-1:free
```

A chat model goes in `--model` and a decision model in `--decision-model`. Both are asked the way the evaluation worker asks them. `--criteria file.json`, such as `{"hint_quality": "..."}`, tries other wording for some checks, `--threshold` moves where a decision model fails a check, and `--out file.json` saves the result for each question. A decision model's probabilities vary between identical runs, so run it several times before choosing between two wordings. `--repeat 5` does that in one command.

Scores are only printed, unless `--experiment` also records each reviewer as a LangSmith experiment on the dataset:

```bash
npx tsx --tsconfig tsconfig.base.json scripts/langsmith-eval/experiments/run-diagram-quiz-reviewers.ts \
  --decision-model typesafe/jev-1.16 --repeat 5 --experiment
```

An experiment has one run for each question and repetition. Each run scores `found_<check>` for every problem labeled on the question, and counts `false_alarms`. The experiment as a whole gets `problems_found` and `false_alarm_rate`: compare experiments by those two. Ignore LangSmith's latency column, because the questions of one quiz share a review.

Hosted Python code evals: `evaluators/final-response.py`. Hosted GLM-5.2 judge files: `evaluators/llm-judge/`. Local RAG judges: `evaluators/rag-llm-judges.ts`.
