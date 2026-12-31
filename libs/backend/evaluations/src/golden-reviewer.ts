/** Asks a rubric reviewer about golden dataset questions the way the evaluation worker asks it. */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  goldenQuizKey,
  type IArtifactExperimentAnswer,
} from '@shared-types/artifact-experiments';
import {
  ARTIFACT_GOLDEN_CHECKS,
  type IArtifactGoldenContent,
} from '@shared-types/artifact-golden-cases';
import type { DiagramQuizRubricWording } from '@shared-types/diagram-quiz-rubric-wording';
import {
  requestDiagramQuizDecisionRubric,
  type IDiagramQuizDecisionResult,
} from './diagram-quiz-decision-rubric';
import {
  buildDiagramQuizRubricItem,
  requestDiagramQuizRubric,
  type IDiagramQuizRubricResult,
  type IRubricItem,
} from './diagram-quiz-rubric';
import type { IRubricReviewOptions } from './evaluation-judge';

const ATTEMPTS = 4;
const RETRY_DELAY_MS = 20_000;

export interface IGoldenQuestion {
  caseId: string;
  questionIndex: number;
  question: IArtifactGoldenContent['question'];
  /** The lessons of the quiz as one text. */
  lesson: string;
  instructions: string;
}

export interface IGoldenQuiz<T extends IGoldenQuestion = IGoldenQuestion> {
  key: string;
  questions: T[];
}

interface IReviewerResult
  extends Pick<
    IDiagramQuizRubricResult,
    'questionChecks' | 'unansweredQuestions'
  > {
  probabilities?: IDiagramQuizDecisionResult['probabilities'];
}

export type GoldenReviewer = (
  items: readonly IRubricItem[],
  instructions: string,
  onCost: IRubricReviewOptions['onCost'],
) => Promise<IReviewerResult>;

export interface IGoldenReview {
  /** Leaves out questions that the model never gave a usable answer about. */
  answers: IArtifactExperimentAnswer[];
  /** Why answers are missing. */
  problem?: string;
  /** Includes what unusable replies cost. */
  costUsd: number;
}

/** The provider will refuse this request however often it is sent. */
export class ReviewerRefusedError extends Error {
  constructor(
    message: string,
    readonly costUsd: number,
  ) {
    super(message);
  }
}

/** The questions of each quiz in their order. The quizzes come in the same order every time. */
export function groupByQuiz<T extends IGoldenQuestion>(
  questions: readonly T[],
): IGoldenQuiz<T>[] {
  const quizzes = new Map<string, T[]>();
  for (const question of questions) {
    const key = goldenQuizKey(question.caseId);
    quizzes.set(key, [...(quizzes.get(key) ?? []), question]);
  }
  return [...quizzes]
    .map(([key, own]) => ({
      key,
      questions: own.sort((a, b) => a.questionIndex - b.questionIndex),
    }))
    .sort((a, b) => a.key.localeCompare(b.key));
}

interface IGoldenReviewerOptions {
  apiKey: string;
  model: string;
  /** Asked yes/no questions through the Decisions API, instead of for a written review. */
  isDecisionModel: boolean;
  wording?: DiagramQuizRubricWording;
  threshold?: number;
}

export function createGoldenReviewer({
  apiKey,
  model,
  isDecisionModel,
  wording,
  threshold,
}: IGoldenReviewerOptions): GoldenReviewer {
  // Experiments have their own spending limit instead of the daily request limit.
  const reserve = async () => undefined;
  if (!isDecisionModel)
    return (items, instructions, onCost) =>
      requestDiagramQuizRubric(apiKey, model, items, instructions, reserve, {
        wording,
        onCost,
      });
  return (items, instructions, onCost) =>
    requestDiagramQuizDecisionRubric(
      apiKey,
      model,
      items,
      instructions,
      reserve,
      { wording, threshold, onCost },
    );
}

/** Keeps the lesson, which a parsing error may quote, out of logs and pages. */
function describeError(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown error';
  if (error instanceof SyntaxError || error instanceof z.ZodError)
    return 'reply was not the expected JSON';
  return error.message.slice(0, 120);
}

/**
 * Asks again about the questions without a usable answer, and keeps the answers to the others.
 * Throws a ReviewerRefusedError if the provider refuses the quiz.
 */
export async function reviewGoldenQuiz(
  { key, questions }: IGoldenQuiz,
  reviewer: GoldenReviewer,
  onFailedAttempt: (attempt: number, reason: string) => void,
): Promise<IGoldenReview> {
  const entries = questions.map(
    ({ caseId, questionIndex, question, lesson }) => {
      const id = createHash('sha256')
        .update(`${key}/${questionIndex}`)
        .digest('hex')
        .slice(0, 16);
      return {
        caseId,
        item: buildDiagramQuizRubricItem(
          `item_${id}`,
          questionIndex,
          question,
          lesson,
        ),
      };
    },
  );
  const answers = new Map<string, IArtifactExperimentAnswer>();
  const inOrder = () =>
    questions.flatMap(({ caseId }) => answers.get(caseId) ?? []);
  let costUsd = 0;
  let problem = '';
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    const open = entries.filter(({ caseId }) => !answers.has(caseId));
    try {
      const { questionChecks, probabilities, unansweredQuestions } =
        await reviewer(
          open.map(({ item }) => item),
          questions[0].instructions,
          (cost) => {
            costUsd += cost;
          },
        );
      for (const { caseId, item } of open) {
        const find = <T extends { questionIndex: number }>(rows?: T[]) =>
          rows?.find((row) => row.questionIndex === item.questionIndex);
        const checks = find(questionChecks)?.checks;
        // An inconclusive verdict is an answer. No verdict is not.
        if (!checks || unansweredQuestions.includes(item.questionIndex))
          continue;
        const likely = find(probabilities)?.checks;
        answers.set(caseId, {
          caseId,
          checks: Object.fromEntries(
            ARTIFACT_GOLDEN_CHECKS.map((check) => [
              check,
              checks[check] ?? 'unclear',
            ]),
          ),
          ...(likely ? { probabilities: likely } : {}),
        });
      }
      if (answers.size === questions.length)
        return { answers: inOrder(), costUsd };
      problem = `${questions.length - answers.size} of ${questions.length} questions were left unanswered`;
    } catch (error) {
      problem = describeError(error);
    }
    onFailedAttempt(attempt, problem);
    // Other client errors will not go away by asking again.
    if (/HTTP 4(?!29)/.test(problem)) {
      if (!answers.size) throw new ReviewerRefusedError(problem, costUsd);
      break;
    }
    if (attempt < ATTEMPTS)
      await new Promise((resolve) =>
        setTimeout(resolve, attempt * RETRY_DELAY_MS),
      );
  }
  return { answers: inOrder(), problem, costUsd };
}
