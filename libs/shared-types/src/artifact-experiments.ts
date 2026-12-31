/** Experiments: a rubric reviewer tried on the golden dataset and scored against its labels. */
import { z } from 'zod';
import {
  artifactEvaluationCheckOutcomeSchema,
  rubricModelSchema,
  type ArtifactEvaluationCheckOutcome,
} from './artifact-evaluations';
import {
  ARTIFACT_GOLDEN_CHECKS,
  artifactGoldenCaseSchema,
  type ArtifactGoldenCheck,
  type IArtifactGoldenChecks,
} from './artifact-golden-cases';

export const ARTIFACT_EXPERIMENTS_COLLECTION = 'artifactExperiments';
/** Under each experiment, as all its answers could outgrow one document. */
export const ARTIFACT_EXPERIMENT_REVIEWS = 'reviews';
export const DEFAULT_EXPERIMENT_REPETITIONS = 5;
export const MAX_EXPERIMENT_REPETITIONS = 10;
export const DEFAULT_EXPERIMENT_BUDGET_USD = 1;
export const MAX_EXPERIMENT_BUDGET_USD = 10;
export const MAX_RUBRIC_WORDING_LENGTH = 2000;

const goldenCheckSchema = z.enum(ARTIFACT_GOLDEN_CHECKS);

/** What an admin chooses. */
export const artifactExperimentRequestSchema = z.object({
  model: rubricModelSchema,
  /** The full wording, so that a later change to the shipped one does not alter it. */
  wording: z.record(
    goldenCheckSchema,
    z.string().trim().min(1).max(MAX_RUBRIC_WORDING_LENGTH),
  ),
  repetitions: z.number().int().min(1).max(MAX_EXPERIMENT_REPETITIONS),
  /** No further review starts once the reported cost reaches this. */
  budgetUsd: z.number().positive().max(MAX_EXPERIMENT_BUDGET_USD),
  note: z.string().trim().max(500),
});
export type IArtifactExperimentRequest = z.infer<
  typeof artifactExperimentRequestSchema
>;

const experimentAnswerSchema = z.object({
  caseId: z.string(),
  checks: z.partialRecord(
    goldenCheckSchema,
    artifactEvaluationCheckOutcomeSchema,
  ),
  /** From a decision model: how likely each check it was asked has a problem. */
  probabilities: z
    .partialRecord(goldenCheckSchema, z.number().min(0).max(1))
    .optional(),
});
export type IArtifactExperimentAnswer = z.infer<typeof experimentAnswerSchema>;

/** One review of one quiz, stored as a document of its own. */
export const artifactExperimentReviewSchema = z.object({
  quizKey: z.string(),
  repetition: z.number().int().nonnegative(),
  /** Leaves out questions that the model never gave a usable answer about. */
  answers: z.array(experimentAnswerSchema),
  /** Why answers are missing. */
  problem: z.string().optional(),
});
export type IArtifactExperimentReview = z.infer<
  typeof artifactExperimentReviewSchema
>;

/** The same for a repeated review, so that it cannot be stored twice. */
export function experimentReviewId({
  quizKey,
  repetition,
}: Pick<IArtifactExperimentReview, 'quizKey' | 'repetition'>): string {
  return `${repetition}-${quizKey}`;
}

export const artifactExperimentStatusSchema = z.enum([
  'queued',
  'running',
  'completed',
  /** The spending limit was reached. */
  'stopped',
  'failed',
]);
export type ArtifactExperimentStatus = z.infer<
  typeof artifactExperimentStatusSchema
>;

export const artifactExperimentSchema = artifactExperimentRequestSchema.extend({
  artifactKind: z.literal('diagramQuiz'),
  split: artifactGoldenCaseSchema.shape.split,
  /** The "dev" experiment that this one repeats on "test". */
  confirms: z.string().optional(),
  createdBy: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  status: artifactExperimentStatusSchema,
  error: z.string().optional(),
  /** The labeled questions of the split when the experiment began. */
  caseIds: z.array(z.string()),
  /** How many answers its reviews hold: one per question and repetition. */
  answered: z.number().int().nonnegative(),
  costUsd: z.number().nonnegative(),
  /** Counts worker runs that did not end properly. */
  attempts: z.number().int().nonnegative(),
  executionId: z.string().optional(),
  leaseUntil: z.number().optional(),
  /** The copy in LangSmith. Unset until there is something to copy. */
  copy: z
    .object({
      status: z.enum(['pending', 'copied', 'failed']),
      attempts: z.number().int().nonnegative(),
      executionId: z.string().optional(),
      leaseUntil: z.number().optional(),
      url: z.string().optional(),
    })
    .optional(),
});
export type IArtifactExperiment = z.infer<typeof artifactExperimentSchema>;

/** The checks of each labeled question by its case ID. */
export type GoldenLabels = ReadonlyMap<string, IArtifactGoldenChecks>;

/** Questions with the same key belong to one quiz, and are reviewed together. */
export function goldenQuizKey(caseId: string): string {
  return caseId.replace(/-\d+$/, '');
}

/** Works from the probability where there is one, so that a new cut-off also applies to old answers. */
export function experimentOutcome(
  { checks, probabilities }: IArtifactExperimentAnswer,
  check: ArtifactGoldenCheck,
  threshold: number,
): ArtifactEvaluationCheckOutcome {
  const probability = probabilities?.[check];
  if (probability !== undefined)
    return probability >= threshold ? 'fail' : 'pass';
  return checks[check] ?? 'unclear';
}

export interface IReviewedExperiment {
  reviews: readonly IArtifactExperimentReview[];
}

/** The labels of the questions that every one of the experiments has answered. */
export function selectComparableLabels(
  labels: GoldenLabels,
  experiments: readonly IReviewedExperiment[],
): GoldenLabels {
  const answered = experiments.map(
    ({ reviews }) =>
      new Set(
        reviews.flatMap(({ answers }) => answers.map(({ caseId }) => caseId)),
      ),
  );
  return new Map(
    [...labels].filter(
      ([caseId, checks]) =>
        Object.keys(checks).length > 0 &&
        answered.every((caseIds) => caseIds.has(caseId)),
    ),
  );
}

/** What the reviewer said about one labeled check, over all repetitions. */
export interface IExperimentJudgement {
  caseId: string;
  check: ArtifactGoldenCheck;
  /** What the label says. */
  expected: 'pass' | 'fail';
  answers: {
    repetition: number;
    outcome: ArtifactEvaluationCheckOutcome;
    probability?: number;
  }[];
}

interface IRange {
  low: number;
  high: number;
}

export interface IExperimentScore {
  /** Checks that a label fails, and how many of them the reviewer failed in an average run. */
  labeled: number;
  found: number;
  /** Checks that a label passes, and how many of them the reviewer failed in an average run. */
  fine: number;
  falseAlarms: number;
  /** Checks that the reviewer left open in an average run. */
  unclear: number;
  /** The lowest and highest run. Unset without two runs that answered every question. */
  foundRange?: IRange;
  falseAlarmsRange?: IRange;
}

export interface IExperimentScores {
  questions: number;
  /** The runs that answered every question. */
  completeRuns: number;
  total: IExperimentScore;
  checks: Record<ArtifactGoldenCheck, IExperimentScore>;
  judgements: IExperimentJudgement[];
}

function countOutcomes(
  { answers }: IExperimentJudgement,
  outcome: ArtifactEvaluationCheckOutcome,
): number {
  return answers.filter((answer) => answer.outcome === outcome).length;
}

/** Whether any answer went against the label. An open check is a miss, but no false alarm. */
export function isMisjudged(judgement: IExperimentJudgement): boolean {
  const failed = countOutcomes(judgement, 'fail');
  return judgement.expected === 'fail'
    ? failed < judgement.answers.length
    : failed > 0;
}

function scoreJudgements(
  judgements: readonly IExperimentJudgement[],
  completeRuns: readonly number[],
): IExperimentScore {
  const labeled = judgements.filter(({ expected }) => expected === 'fail');
  const fine = judgements.filter(({ expected }) => expected === 'pass');
  // A share of the answers, so that a missing one is neither a miss nor a pass.
  const perRun = (
    entries: readonly IExperimentJudgement[],
    outcome: ArtifactEvaluationCheckOutcome,
  ) =>
    entries.reduce(
      (sum, entry) =>
        sum + countOutcomes(entry, outcome) / entry.answers.length,
      0,
    );
  const range = (entries: readonly IExperimentJudgement[]): IRange => {
    const runs = completeRuns.map(
      (run) =>
        entries.filter(({ answers }) =>
          answers.some(
            ({ repetition, outcome }) =>
              repetition === run && outcome === 'fail',
          ),
        ).length,
    );
    return { low: Math.min(...runs), high: Math.max(...runs) };
  };
  return {
    labeled: labeled.length,
    found: perRun(labeled, 'fail'),
    fine: fine.length,
    falseAlarms: perRun(fine, 'fail'),
    unclear: perRun(judgements, 'unclear'),
    ...(completeRuns.length > 1
      ? { foundRange: range(labeled), falseAlarmsRange: range(fine) }
      : {}),
  };
}

/** Scores an experiment on the labeled questions that it has answered. */
export function scoreExperiment(
  { reviews }: IReviewedExperiment,
  labels: GoldenLabels,
  threshold: number,
): IExperimentScores {
  const compared = selectComparableLabels(labels, [{ reviews }]);
  const answers = reviews.flatMap((review) =>
    review.answers.map((answer) => ({
      ...answer,
      repetition: review.repetition,
    })),
  );
  const judgements = [...compared].flatMap(([caseId, checks]) => {
    const own = answers.filter((answer) => answer.caseId === caseId);
    return ARTIFACT_GOLDEN_CHECKS.flatMap((check): IExperimentJudgement[] => {
      const expected = checks[check];
      if (!expected) return [];
      return [
        {
          caseId,
          check,
          expected,
          answers: own.map((answer) => ({
            repetition: answer.repetition,
            outcome: experimentOutcome(answer, check, threshold),
            probability: answer.probabilities?.[check],
          })),
        },
      ];
    });
  });
  const completeRuns = [
    ...new Set(answers.map(({ repetition }) => repetition)),
  ].filter(
    (run) =>
      new Set(
        answers.flatMap(({ caseId, repetition }) =>
          repetition === run && compared.has(caseId) ? [caseId] : [],
        ),
      ).size === compared.size,
  );
  const score = (check: ArtifactGoldenCheck) =>
    scoreJudgements(
      judgements.filter((judgement) => judgement.check === check),
      completeRuns,
    );
  return {
    questions: compared.size,
    completeRuns: completeRuns.length,
    total: scoreJudgements(judgements, completeRuns),
    checks: {
      source_grounding: score('source_grounding'),
      unique_answer: score('unique_answer'),
      distractor_quality: score('distractor_quality'),
      visual_clues: score('visual_clues'),
      instruction_adherence: score('instruction_adherence'),
      hint_quality: score('hint_quality'),
      pedagogical_quality: score('pedagogical_quality'),
    },
    judgements,
  };
}
