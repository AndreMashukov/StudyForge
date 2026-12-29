import {
  ARTIFACT_EVALUATION_RUBRIC,
  type ArtifactEvaluationCheckOutcome,
  type IArtifactEvaluation,
  type IArtifactEvaluationAnswer,
  type IArtifactEvaluationResult,
} from '@shared-types/artifact-evaluations';
import { DIAGRAM_QUIZ_QUESTION_COUNT } from '@shared-types';
import { formatUsd, hasCost } from './generation-metrics';

/** A usable question also needs an agreed key and no gate blocker. */
const RUBRIC_CHECKS = [
  'source_grounding',
  'unique_answer',
  'distractor_quality',
  'visual_clues',
];
/** How many findings per check were kept before questionChecks existed. */
const SAVED_FINDINGS_LIMIT = 12;

type EvaluatedGeneration = Pick<
  IArtifactEvaluation,
  'rubricVersion' | 'generationStatus' | 'result'
>;
type QuestionOutcome = 'usable' | 'inconclusive' | 'failed';

export interface IUsableQuestions {
  requested: number;
  usable: number;
  /** No check failed, but at least one could not be settled. */
  inconclusive: number;
  /** Failed a check, or was never generated. */
  failed: number;
}

/** Works out one check for a question from an evaluation without questionChecks. */
function inferCheckOutcome(
  answer: IArtifactEvaluationAnswer | undefined,
  index: number,
): ArtifactEvaluationCheckOutcome {
  const findings = answer?.findings ?? [];
  const unclearReasons = answer?.unclearReasons ?? [];
  const isNamed = (entries: readonly { questionIndex: number }[]) =>
    entries.some(({ questionIndex }) => questionIndex === index);
  if (isNamed(findings)) return 'fail';
  if (isNamed(unclearReasons)) return 'unclear';
  if (answer?.choice === 'pass') return 'pass';
  // The problem is with the other questions, unless none is named or a full
  // list may have dropped a finding about this one.
  const namesOthers = findings.length > 0 || unclearReasons.length > 0;
  return namesOthers && findings.length < SAVED_FINDINGS_LIMIT
    ? 'pass'
    : 'unclear';
}

function getCheckOutcome(
  { questionChecks, quality }: IArtifactEvaluationResult,
  name: string,
  index: number,
): ArtifactEvaluationCheckOutcome {
  if (!questionChecks) return inferCheckOutcome(quality[name], index);
  const recorded = questionChecks.find(
    ({ questionIndex }) => questionIndex === index,
  );
  return recorded?.checks[name] ?? 'unclear';
}

/** Says how many questions an inconclusive check passed, if that is known. */
export function describeInconclusiveCheck(
  name: string,
  result?: IArtifactEvaluationResult,
): string {
  if (!result?.questionChecks && !result?.quality[name]?.unclearReasons?.length)
    return 'Inconclusive';
  const { questionCount } = result;
  const outcomes = Array.from({ length: questionCount }, (_, index) =>
    getCheckOutcome(result, name, index),
  );
  const count = (outcome: ArtifactEvaluationCheckOutcome) =>
    outcomes.filter((entry) => entry === outcome).length;
  return `${count('pass')} of ${questionCount} passed, ${count('unclear')} inconclusive`;
}

function assessQuestion(
  result: IArtifactEvaluationResult,
  index: number,
): QuestionOutcome {
  const outcomes = RUBRIC_CHECKS.map((name) =>
    getCheckOutcome(result, name, index),
  );
  const judged = result.questions.find(
    ({ questionIndex }) => questionIndex === index,
  );
  const keyUnsettled = !judged || judged.answer.choice === 'unclear';
  const isBlocked = result.gateFailures.some(
    ({ severity, path }) =>
      severity === 'blocker' &&
      // Without a question in its path, a blocker is about the whole quiz.
      (!path?.startsWith('questions[') ||
        path.startsWith(`questions[${index}]`)),
  );
  if (
    isBlocked ||
    (!keyUnsettled && !judged.matches) ||
    outcomes.includes('fail')
  )
    return 'failed';
  return keyUnsettled || outcomes.includes('unclear')
    ? 'inconclusive'
    : 'usable';
}

/** Undefined when there is nothing to measure with the current rubric. */
export function countUsableQuestions({
  rubricVersion,
  generationStatus,
  result,
}: EvaluatedGeneration): IUsableQuestions | undefined {
  if (!result || rubricVersion !== ARTIFACT_EVALUATION_RUBRIC) return undefined;
  const { questionCount, gateFailures } = result;
  // The learner deleted the quiz before it was checked.
  if (
    generationStatus === 'completed' &&
    !questionCount &&
    !gateFailures.some(({ severity }) => severity === 'blocker')
  )
    return undefined;
  const outcomes = Array.from({ length: questionCount }, (_, index) =>
    assessQuestion(result, index),
  );
  const requested = Math.max(DIAGRAM_QUIZ_QUESTION_COUNT, questionCount);
  const usable = outcomes.filter((outcome) => outcome === 'usable').length;
  const inconclusive = outcomes.filter(
    (outcome) => outcome === 'inconclusive',
  ).length;
  return {
    requested,
    usable,
    inconclusive,
    failed: requested - usable - inconclusive,
  };
}

export function sumUsableQuestions(
  evaluations: readonly EvaluatedGeneration[],
): IUsableQuestions {
  const total = { requested: 0, usable: 0, inconclusive: 0, failed: 0 };
  for (const evaluation of evaluations) {
    const counts = countUsableQuestions(evaluation);
    if (!counts) continue;
    total.requested += counts.requested;
    total.usable += counts.usable;
    total.inconclusive += counts.inconclusive;
    total.failed += counts.failed;
  }
  return total;
}

/** Includes what failed generations cost. Skips evaluations without a cost. */
export function formatCostPerUsableQuestion(
  evaluations: readonly EvaluatedGeneration[],
): string {
  let costUsd = 0;
  let usable = 0;
  for (const evaluation of evaluations) {
    const counts = countUsableQuestions(evaluation);
    const usage = evaluation.result?.generationUsage;
    if (!counts || !usage || !hasCost(usage)) continue;
    costUsd += usage.costUsd;
    usable += counts.usable;
  }
  return formatUsd(usable ? costUsd / usable : undefined);
}
