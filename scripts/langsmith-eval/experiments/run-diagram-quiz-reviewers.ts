#!/usr/bin/env npx tsx
/**
 * Runs rubric reviewers over the diagram quiz golden dataset and counts how many of the labeled
 * problems each one finds. Calls them the way the evaluation worker does. Writes nothing to
 * LangSmith unless --experiment is given. Scores the model only: the code gates are the same for
 * every model.
 *
 * Usage, from the repo root:
 *   npx tsx --tsconfig tsconfig.base.json \
 *     scripts/langsmith-eval/experiments/run-diagram-quiz-reviewers.ts \
 *     --model <openrouter-id> [--decision-model <id>] [--split dev|test] [--criteria file.json] \
 *     [--repeat n] [--experiment] [--out file.json]
 *
 * --model is a chat model that writes a review. --decision-model, such as typesafe/jev-1.16, is
 * asked each check as a yes/no question and fails it from --threshold up.
 * --criteria replaces the wording of some checks, such as {"hint_quality": "..."}.
 * --repeat reviews every quiz n times, because answers can differ between identical requests.
 * --experiment also records each reviewer as a LangSmith experiment on the dataset.
 * Tune on "dev". Use "test" once, for the model and wording you settle on.
 * Needs LANGSMITH_API_KEY and OPENROUTER_API_KEY. Paid models use credits.
 */
import * as fs from 'node:fs';
import { parseArgs } from 'node:util';
import { Client } from 'langsmith';
import type { Example } from 'langsmith/schemas';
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
  DIAGRAM_QUIZ_RUBRIC_CRITERIA,
} from '@shared-types/diagram-quiz-rubric-wording';
import { recordExperiment } from '../../../libs/backend/evaluations/src/experiment-recorder';
import {
  createGoldenReviewer,
  groupByQuiz,
  reviewGoldenQuiz,
  ReviewerRefusedError,
  type GoldenReviewer,
  type IGoldenQuestion,
  type IGoldenQuiz,
  type IGoldenReview,
} from '../../../libs/backend/evaluations/src/golden-reviewer';
import { loadEvalEnv, requireEnv } from '../shared/env';

const exampleSchema = z.object({
  id: z.string(),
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

interface IQuestion extends IGoldenQuestion {
  exampleId: string;
  quizTitle: string;
  labels: z.infer<typeof exampleSchema>['outputs']['checks'];
}
type IQuiz = IGoldenQuiz<IQuestion>;

interface IQuizReview extends IGoldenReview {
  quiz: IQuiz;
  repetition: number;
}

interface IScore {
  labeled: number;
  found: number;
  fine: number;
  falseAlarms: number;
  unsettled: number;
}

/** The split's examples, and the same questions grouped by quiz. */
async function readSplit(client: Client, split: string) {
  const examples: Example[] = [];
  const questions: IQuestion[] = [];
  for await (const example of client.listExamples({
    datasetName: ARTIFACT_GOLDEN_DATASET,
    splits: [split],
  })) {
    examples.push(example);
    const { id, inputs, outputs, metadata } = exampleSchema.parse(example);
    questions.push({
      ...metadata,
      exampleId: id,
      question: inputs.question,
      lesson: inputs.lesson.content,
      instructions: inputs.instructions,
      labels: outputs.checks,
    });
  }
  return { examples, quizzes: groupByQuiz(questions) };
}

/** Reviews a quiz once per repetition, however many of its questions ask for that review. */
function reviewOncePerQuiz(model: string, reviewer: GoldenReviewer) {
  const reviews = new Map<string, Promise<IQuizReview>>();
  const ask = async (quiz: IQuiz, repetition: number): Promise<IQuizReview> => {
    try {
      const review = await reviewGoldenQuiz(quiz, reviewer, (attempt, reason) =>
        console.log(`  ${model}: attempt ${attempt} failed: ${reason}`),
      );
      return { ...review, quiz, repetition };
    } catch (error) {
      if (!(error instanceof ReviewerRefusedError)) throw error;
      return { quiz, repetition, answers: [], costUsd: error.costUsd };
    }
  };
  const review = (quiz: IQuiz, repetition: number) => {
    const key = `${quiz.key}/${repetition}`;
    const pending = reviews.get(key) ?? ask(quiz, repetition);
    reviews.set(key, pending);
    return pending;
  };
  return { review, all: () => Promise.all(reviews.values()) };
}

function outcomeOf(
  { answers }: IQuizReview,
  { caseId }: IQuestion,
  check: ArtifactGoldenCheck,
) {
  const answer = answers.find((entry) => entry.caseId === caseId);
  return answer?.checks[check] ?? 'unclear';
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
  for (const review of reviews.filter(({ answers }) => answers.length))
    for (const question of review.quiz.questions) {
      const expected = question.labels[check];
      if (!expected) continue;
      const actual = outcomeOf(review, question, check);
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
    .filter(({ answers }) => answers.length)
    .flatMap(({ quiz }) => quiz.questions);
  return {
    model,
    answered: `${answered.length}/${questions.length}`,
    found: `${total('found')}/${total('labeled')}`,
    falseAlarms: `${total('falseAlarms')}/${total('fine')}`,
    unsettled: total('unsettled'),
    costUsd: reviews.reduce((sum, { costUsd }) => sum + costUsd, 0),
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
      repeat: { type: 'string', default: '1' },
      experiment: { type: 'boolean', default: false },
      out: { type: 'string' },
    },
  });
  const split = z.enum(['dev', 'test']).parse(values.split);
  const threshold = z.coerce.number().min(0).max(1).parse(values.threshold);
  const repeat = z.coerce.number().int().min(1).max(20).parse(values.repeat);
  loadEvalEnv();
  const apiKey = requireEnv('OPENROUTER_API_KEY');
  const wording = values.criteria
    ? z
        .partialRecord(z.enum(ARTIFACT_GOLDEN_CHECKS), z.string().min(1))
        .parse(JSON.parse(fs.readFileSync(values.criteria, 'utf8')))
    : undefined;
  const reviewers = [
    ...(values.model ?? []).map((model) => ({ model, isDecisionModel: false })),
    ...(values['decision-model'] ?? []).map((model) => ({
      model,
      isDecisionModel: true,
    })),
  ];
  if (!reviewers.length)
    throw new Error('Name at least one --model or --decision-model');

  const client = new Client({ apiKey: requireEnv('LANGSMITH_API_KEY') });
  const { quizzes, examples } = await readSplit(client, split);
  if (!quizzes.length) throw new Error(`No examples in the ${split} split`);
  console.log(
    `${split}: ${examples.length} questions in ${quizzes.length} quizzes, each reviewed ${repeat} time(s)`,
  );

  const runs = await Promise.all(
    reviewers.map(async ({ model, isDecisionModel }) => {
      const shipped = isDecisionModel
        ? DECISION_RUBRIC_CRITERIA
        : DIAGRAM_QUIZ_RUBRIC_CRITERIA;
      const { review, all } = reviewOncePerQuiz(
        model,
        createGoldenReviewer({
          apiKey,
          model,
          isDecisionModel,
          wording: { ...shipped, ...wording },
          threshold,
        }),
      );
      if (values.experiment) {
        const places = new Map(
          quizzes.flatMap((quiz) =>
            quiz.questions.map(
              ({
                exampleId,
                caseId,
              }): [string, { quiz: IQuiz; caseId: string }] => [
                exampleId,
                { quiz, caseId },
              ],
            ),
          ),
        );
        await recordExperiment({
          client,
          examples,
          repetitions: repeat,
          threshold,
          experimentPrefix: `${model.split('/').pop()}-${split}`,
          metadata: {
            model,
            split,
            ...(isDecisionModel ? { threshold } : {}),
            ...(wording ? { criteria: wording } : {}),
          },
          readAnswer: async (exampleId, repetition) => {
            const place = places.get(exampleId);
            if (!place) return undefined;
            const { answers } = await review(place.quiz, repetition);
            return answers.find(({ caseId }) => caseId === place.caseId);
          },
        }).catch((error: unknown) =>
          // The answers are paid for, so they are still printed.
          console.error(
            `  ${model}: ${error instanceof Error ? error.message : error}`,
          ),
        );
      } else
        for (let repetition = 0; repetition < repeat; repetition += 1)
          for (const [index, quiz] of quizzes.entries()) {
            await review(quiz, repetition);
            console.log(
              `  ${model}: ${repetition * quizzes.length + index + 1}/${repeat * quizzes.length} quizzes`,
            );
          }
      const reviews = await all();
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
            review.quiz.questions.map((question) => ({
              quizTitle: question.quizTitle,
              questionNumber: question.questionIndex + 1,
              run: review.repetition + 1,
              labeled: question.labels,
              reviewer: Object.fromEntries(
                ARTIFACT_GOLDEN_CHECKS.map((check) => [
                  check,
                  outcomeOf(review, question, check),
                ]),
              ),
              probabilities: review.answers.find(
                ({ caseId }) => caseId === question.caseId,
              )?.probabilities,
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
