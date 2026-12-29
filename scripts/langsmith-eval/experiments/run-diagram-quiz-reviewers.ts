#!/usr/bin/env npx tsx
/**
 * Runs rubric reviewers over the diagram quiz golden dataset and counts how many of the labeled
 * problems each one finds. Calls them the way the evaluation worker does. Writes nothing to
 * LangSmith. Scores the model only: the code gates are the same for every model.
 *
 * Usage, from the repo root:
 *   npx tsx --tsconfig tsconfig.base.json \
 *     scripts/langsmith-eval/experiments/run-diagram-quiz-reviewers.ts \
 *     --model <openrouter-id> [--decision-model <id>] [--split dev|test] [--criteria file.json] [--out file.json]
 *
 * --model is a chat model that writes a review. --decision-model, such as typesafe/jev-1.16, is
 * asked each check as a yes/no question and fails it from --threshold up.
 * --criteria replaces the wording of some checks, such as {"hint_quality": "..."}.
 * Tune on "dev". Use "test" once, for the model and wording you settle on.
 * Needs LANGSMITH_API_KEY and OPENROUTER_API_KEY. Paid models use credits.
 */
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { Client } from 'langsmith';
import { z } from 'zod';
import {
  ARTIFACT_GOLDEN_CHECKS,
  ARTIFACT_GOLDEN_DATASET,
  artifactGoldenContentSchema,
  type ArtifactGoldenCheck,
} from '@shared-types/artifact-golden-cases';
import {
  DECISION_RUBRIC_CRITERIA,
  DECISION_RUBRIC_THRESHOLD,
  requestDiagramQuizDecisionRubric,
  type IDiagramQuizDecisionResult,
} from '../../../libs/backend/evaluations/src/diagram-quiz-decision-rubric';
import {
  buildDiagramQuizRubricItem,
  DIAGRAM_QUIZ_RUBRIC_CRITERIA,
  requestDiagramQuizRubric,
  type IDiagramQuizRubricResult,
} from '../../../libs/backend/evaluations/src/diagram-quiz-rubric';
import { loadEvalEnv, requireEnv } from '../shared/env';

const ATTEMPTS = 4;
const RETRY_DELAY_MS = 20_000;

const exampleSchema = z.object({
  inputs: z.object({
    question: artifactGoldenContentSchema.shape.question,
    lesson: z.object({ content: z.string() }),
    instructions: z.string(),
  }),
  outputs: z.object({
    checks: z.partialRecord(
      z.enum(ARTIFACT_GOLDEN_CHECKS),
      z.enum(['pass', 'fail']),
    ),
  }),
  metadata: z.object({
    caseId: z.string(),
    quizTitle: z.string(),
    questionIndex: z.number().int().nonnegative(),
  }),
});
type IExample = z.infer<typeof exampleSchema>;

interface IQuiz {
  key: string;
  title: string;
  questions: IExample[];
}

type IRubricItem = ReturnType<typeof buildDiagramQuizRubricItem>;

interface IReview
  extends Pick<IDiagramQuizRubricResult, 'questionChecks' | 'costUsd'> {
  /** From a decision model: how likely each check of each question has a problem. */
  probabilities?: IDiagramQuizDecisionResult['probabilities'];
}

type Ask = (items: IRubricItem[], instructions: string) => Promise<IReview>;

interface IQuizReview {
  quiz: IQuiz;
  /** Null if the model never gave a usable reply. */
  result: IReview | null;
}

interface IScore {
  labeled: number;
  found: number;
  fine: number;
  falseAlarms: number;
  unsettled: number;
}

async function readQuizzes(split: string): Promise<IQuiz[]> {
  const client = new Client({ apiKey: requireEnv('LANGSMITH_API_KEY') });
  const quizzes = new Map<string, IQuiz>();
  for await (const example of client.listExamples({
    datasetName: ARTIFACT_GOLDEN_DATASET,
    splits: [split],
  })) {
    const parsed = exampleSchema.parse(example);
    // A case ID is the quiz's version hash and the question number.
    const key = parsed.metadata.caseId.replace(/-\d+$/, '');
    const quiz = quizzes.get(key) ?? {
      key,
      title: parsed.metadata.quizTitle,
      questions: [],
    };
    quiz.questions.push(parsed);
    quizzes.set(key, quiz);
  }
  for (const quiz of quizzes.values())
    quiz.questions.sort(
      (a, b) => a.metadata.questionIndex - b.metadata.questionIndex,
    );
  return [...quizzes.values()].sort((a, b) => a.key.localeCompare(b.key));
}

/** Keeps the lesson that a parsing error may quote out of the console. */
function describeError(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown error';
  if (error instanceof SyntaxError || error instanceof z.ZodError)
    return 'reply was not the expected JSON';
  return error.message.slice(0, 120);
}

async function reviewQuiz(
  model: string,
  ask: Ask,
  quiz: IQuiz,
): Promise<IQuizReview> {
  const items = quiz.questions.map(({ inputs, metadata }) => {
    const id = createHash('sha256')
      .update(`${quiz.key}/${metadata.questionIndex}`)
      .digest('hex')
      .slice(0, 16);
    return buildDiagramQuizRubricItem(
      `item_${id}`,
      metadata.questionIndex,
      inputs.question,
      inputs.lesson.content,
    );
  });
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    try {
      const result = await ask(items, quiz.questions[0].inputs.instructions);
      return { quiz, result };
    } catch (error) {
      const reason = describeError(error);
      console.log(`  ${model}: attempt ${attempt} failed: ${reason}`);
      // Other client errors will not go away by asking again.
      if (/HTTP 4(?!29)/.test(reason)) break;
      if (attempt < ATTEMPTS) await sleep(attempt * RETRY_DELAY_MS);
    }
  }
  return { quiz, result: null };
}

function outcomeOf(
  { result }: IQuizReview,
  questionIndex: number,
  check: ArtifactGoldenCheck,
) {
  const row = result?.questionChecks.find(
    (entry) => entry.questionIndex === questionIndex,
  );
  return row?.checks[check] ?? 'unclear';
}

function scoreCheck(
  reviews: IQuizReview[],
  check: ArtifactGoldenCheck,
): IScore {
  const score = {
    labeled: 0,
    found: 0,
    fine: 0,
    falseAlarms: 0,
    unsettled: 0,
  };
  // A quiz the model never answered says nothing about how it judges.
  for (const review of reviews.filter(({ result }) => result))
    for (const { outputs, metadata } of review.quiz.questions) {
      const expected = outputs.checks[check];
      if (!expected) continue;
      const actual = outcomeOf(review, metadata.questionIndex, check);
      if (actual === 'unclear') score.unsettled += 1;
      if (expected === 'fail') {
        score.labeled += 1;
        if (actual === 'fail') score.found += 1;
      } else {
        score.fine += 1;
        if (actual === 'fail') score.falseAlarms += 1;
      }
    }
  return score;
}

function summarize(model: string, reviews: IQuizReview[]) {
  const scores = ARTIFACT_GOLDEN_CHECKS.map((check) => ({
    check,
    ...scoreCheck(reviews, check),
  }));
  const total = (key: keyof IScore) =>
    scores.reduce((sum, score) => sum + score[key], 0);
  const questions = reviews.flatMap(({ quiz }) => quiz.questions);
  const answered = reviews
    .filter(({ result }) => result)
    .flatMap(({ quiz }) => quiz.questions);
  return {
    model,
    answered: `${answered.length}/${questions.length}`,
    found: `${total('found')}/${total('labeled')}`,
    falseAlarms: `${total('falseAlarms')}/${total('fine')}`,
    unsettled: total('unsettled'),
    costUsd: reviews.reduce(
      (sum, { result }) => sum + (result?.costUsd ?? 0),
      0,
    ),
    scores,
  };
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      model: { type: 'string', multiple: true },
      'decision-model': { type: 'string', multiple: true },
      threshold: {
        type: 'string',
        default: String(DECISION_RUBRIC_THRESHOLD),
      },
      split: { type: 'string', default: 'dev' },
      criteria: { type: 'string' },
      out: { type: 'string' },
    },
  });
  const split = z.enum(['dev', 'test']).parse(values.split);
  const threshold = z.coerce.number().min(0).max(1).parse(values.threshold);
  loadEvalEnv();
  const apiKey = requireEnv('OPENROUTER_API_KEY');
  const reviewers: { model: string; ask: Ask }[] = [
    ...(values.model ?? []).map((model) => ({
      model,
      ask: (items: IRubricItem[], instructions: string) =>
        requestDiagramQuizRubric(
          apiKey,
          model,
          items,
          instructions,
          async () => undefined,
        ),
    })),
    ...(values['decision-model'] ?? []).map((model) => ({
      model,
      ask: async (items: IRubricItem[], instructions: string) => {
        const review = await requestDiagramQuizDecisionRubric(
          apiKey,
          model,
          items,
          instructions,
          async () => undefined,
          threshold,
        );
        // Unanswered questions would count against the model, so the quiz is asked again.
        if (review.incomplete)
          throw new Error('Not every question was answered');
        return review;
      },
    })),
  ];
  if (!reviewers.length)
    throw new Error('Name at least one --model or --decision-model');
  if (values.criteria) {
    const wording = z
      .partialRecord(z.enum(ARTIFACT_GOLDEN_CHECKS), z.string().min(1))
      .parse(JSON.parse(fs.readFileSync(values.criteria, 'utf8')));
    // Each reviewer reads its own object with every request.
    Object.assign(DIAGRAM_QUIZ_RUBRIC_CRITERIA, wording);
    Object.assign(DECISION_RUBRIC_CRITERIA, wording);
  }

  const quizzes = await readQuizzes(split);
  if (!quizzes.length) throw new Error(`No examples in the ${split} split`);
  console.log(
    `${split}: ${quizzes.flatMap(({ questions }) => questions).length} questions in ${quizzes.length} quizzes`,
  );

  const runs = await Promise.all(
    reviewers.map(async ({ model, ask }) => {
      const reviews: IQuizReview[] = [];
      for (const quiz of quizzes) {
        reviews.push(await reviewQuiz(model, ask, quiz));
        console.log(`  ${model}: ${reviews.length}/${quizzes.length} quizzes`);
      }
      return { ...summarize(model, reviews), reviews };
    }),
  );

  console.table(
    Object.fromEntries(
      runs.map(
        ({ model, answered, found, falseAlarms, unsettled, costUsd }) => [
          model,
          { answered, found, falseAlarms, unsettled, costUsd },
        ],
      ),
    ),
  );
  console.log('Found / labeled problems per check, and (false alarms):');
  console.table(
    Object.fromEntries(
      runs.map(({ model, scores }) => [
        model,
        Object.fromEntries(
          scores.map(({ check, found, labeled, falseAlarms }) => [
            check.replace(/_quality|_adherence|_clues|_grounding|_answer/, ''),
            `${found}/${labeled} (${falseAlarms})`,
          ]),
        ),
      ]),
    ),
  );
  if (values.out)
    fs.writeFileSync(
      values.out,
      JSON.stringify(
        runs.map(({ reviews, ...run }) => ({
          ...run,
          questions: reviews.flatMap((review) =>
            review.quiz.questions.map(({ outputs, metadata }) => ({
              quizTitle: review.quiz.title,
              questionNumber: metadata.questionIndex + 1,
              labeled: outputs.checks,
              reviewer: Object.fromEntries(
                ARTIFACT_GOLDEN_CHECKS.map((check) => [
                  check,
                  outcomeOf(review, metadata.questionIndex, check),
                ]),
              ),
              probabilities: review.result?.probabilities?.find(
                (entry) => entry.questionIndex === metadata.questionIndex,
              )?.checks,
            })),
          ),
        })),
        null,
        2,
      ),
    );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
