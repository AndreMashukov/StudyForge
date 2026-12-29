/**
 * Rubric review by a decision model, which answers a yes/no question for each check of each
 * question with a probability. It cannot quote evidence, so a finding carries the probability.
 */
import { logger } from 'firebase-functions/v2';
import type {
  ArtifactEvaluationCheckOutcome,
  ArtifactEvaluationUnclearReason,
  IArtifactEvaluationAnswer,
} from '@shared-types/artifact-evaluations';
import {
  ARTIFACT_GOLDEN_CHECKS,
  type ArtifactGoldenCheck,
} from '@shared-types/artifact-golden-cases';
import {
  DIAGRAM_QUIZ_RUBRIC_CRITERIA,
  mergeQuizRubricAnswers,
  type IDiagramQuizRubricResult,
  type IRubricItem,
} from './diagram-quiz-rubric';
import {
  evaluationMessage,
  redactEvaluationText,
  requestEvaluationProbabilities,
  type IEvaluationYesNoQuestion,
} from './evaluation-judge';

/** A check fails from this probability of a problem up. */
export const DECISION_RUBRIC_THRESHOLD = 0.5;

/** A rate limit or a passing fault has often cleared after this. */
const RETRY_DELAY_MS = 2_000;

/**
 * Worded as measured on the golden dataset. Change them only together with a new measurement by
 * scripts/langsmith-eval/experiments/run-diagram-quiz-reviewers.ts, over several runs, because the
 * model's probabilities vary between identical requests.
 */
export const DECISION_RUBRIC_CRITERIA: Record<ArtifactGoldenCheck, string> = {
  ...DIAGRAM_QUIZ_RUBRIC_CRITERIA,
  distractor_quality:
    'Fail if a learner could rule out any wrong option without knowing the tested content: it shows another part of the topic, contradicts what the stem already says, or contradicts itself.',
  visual_clues:
    'Compare the looks of all four options. Fail if one differs from the others in number of nodes, label length, layout direction, shapes, colours or icons enough that a learner could pick or drop it for that reason. Cite that option and a contrasting one.',
  instruction_adherence:
    'Check all four options against each supplied instruction about layout, size, colours, diagram types, characters and node counts. Fail if any option breaks one, and cite the instruction and the option. Ignore missing decoration such as emojis. If there are no instructions, answer unclear.',
};

export interface IDiagramQuizDecisionResult extends IDiagramQuizRubricResult {
  /** The probability of a problem. A check that was not asked or answered is left out. */
  probabilities: { questionIndex: number; checks: Record<string, number> }[];
}

type IDecisionReply = Awaited<
  ReturnType<typeof requestEvaluationProbabilities>
>;

interface ICheckAnswer extends IArtifactEvaluationAnswer {
  choice: ArtifactEvaluationCheckOutcome;
}

function unclear(
  { questionIndex }: IRubricItem,
  reason: ArtifactEvaluationUnclearReason,
): ICheckAnswer {
  return {
    choice: 'unclear',
    confidence: null,
    evidence: [],
    unclearReasons: [{ questionIndex, reason }],
  };
}

/** The answer to a check that needs no question, because what it judges is missing. */
function answerWithoutAsking(
  check: ArtifactGoldenCheck,
  item: IRubricItem,
  instructions: string,
): ICheckAnswer | undefined {
  if (check === 'hint_quality' && !item.hint?.trim())
    return { choice: 'pass', confidence: null, evidence: [] };
  if (check === 'instruction_adherence' && !instructions.trim())
    return unclear(item, 'context_missing');
  if (
    (check === 'source_grounding' || check === 'unique_answer') &&
    !item.sourcePassages.length
  )
    return unclear(item, 'context_missing');
  return undefined;
}

function judge(
  item: IRubricItem,
  probability: number | undefined,
  threshold: number,
): ICheckAnswer {
  if (probability === undefined) return unclear(item, 'no_answer');
  const { questionIndex } = item;
  const evidence = [{ step: 'final_question', questionIndex }];
  if (probability < threshold)
    return { choice: 'pass', confidence: null, evidence };
  return {
    choice: 'fail',
    confidence: null,
    evidence,
    findings: [
      {
        questionIndex,
        explanation: `The reviewer puts the chance of a problem at ${Math.round(probability * 100)}%. It is a decision model, so it gives no reason or quote.`,
        optionExcerpts: [],
      },
    ],
  };
}

/** Asks the checks of one question that there is something to judge by. */
function askQuestion(
  apiKey: string,
  model: string,
  item: IRubricItem,
  instructions: string,
): Promise<IDecisionReply> {
  const { stem, options, key, hint, sourcePassages } = item;
  const asked = ARTIFACT_GOLDEN_CHECKS.filter(
    (check) => !answerWithoutAsking(check, item, instructions),
  );
  return requestEvaluationProbabilities(
    apiKey,
    model,
    [
      evaluationMessage('user', {
        stem,
        options,
        key,
        hint,
        sourcePassages,
        instructions,
      }),
    ],
    Object.fromEntries(
      asked.map((check): [string, IEvaluationYesNoQuestion] => [
        check,
        {
          type: 'noul',
          instructions: `Does this diagram quiz question have a problem with ${check.replace(/_/g, ' ')}? The standard: ${DECISION_RUBRIC_CRITERIA[check]}`,
          criteria: {
            true: 'It has this problem.',
            false: 'It meets the standard.',
          },
        },
      ]),
    ),
  );
}

/**
 * Asks about every question, then once more about those whose request failed, so that one failure
 * does not cost the answers to the others.
 */
async function askEachQuestion(
  items: readonly IRubricItem[],
  ask: (item: IRubricItem) => Promise<IDecisionReply>,
  reserveRequests: (requests: number) => Promise<void>,
) {
  const results = await Promise.allSettled(items.map(ask));
  const failed = results.flatMap((result, index) =>
    result.status === 'rejected' ? [index] : [],
  );
  if (!failed.length) return results;
  try {
    await reserveRequests(failed.length);
  } catch {
    // Without room in the daily limit, what was answered stands.
    return results;
  }
  await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
  const again = await Promise.allSettled(
    failed.map((index) => ask(items[index])),
  );
  again.forEach((result, position) => {
    results[failed[position]] = result;
  });
  return results;
}

/** Reviews each question with its own request. */
export async function requestDiagramQuizDecisionRubric(
  apiKey: string,
  model: string,
  items: readonly IRubricItem[],
  effectiveInstructions: string,
  reserveRequests: (requests: number) => Promise<void>,
  threshold = DECISION_RUBRIC_THRESHOLD,
): Promise<IDiagramQuizDecisionResult> {
  const instructions = redactEvaluationText(effectiveInstructions);
  const results = await askEachQuestion(
    items,
    (item) => askQuestion(apiKey, model, item, instructions),
    reserveRequests,
  );
  const failures: unknown[] = results.flatMap((result) =>
    result.status === 'rejected' ? [result.reason] : [],
  );
  if (failures.length) {
    // With nothing to keep, the worker handles the failure as it does any other.
    if (failures.length === items.length) throw failures[0];
    const [error] = failures;
    // A parsing error could quote the reply.
    logger.warn('Rubric reviewer did not answer every question', {
      unanswered: failures.length,
      reason:
        error instanceof Error && !(error instanceof SyntaxError)
          ? error.message
          : 'Invalid reply',
    });
  }
  const reviews = items.map((item, index) => {
    const result = results[index];
    const reply = result.status === 'fulfilled' ? result.value : undefined;
    const answers = new Map(
      ARTIFACT_GOLDEN_CHECKS.map(
        (check): [ArtifactGoldenCheck, ICheckAnswer] => [
          check,
          answerWithoutAsking(check, item, instructions) ??
            judge(item, reply?.probabilities[check], threshold),
        ],
      ),
    );
    return { item, reply, answers };
  });
  const replies = reviews.flatMap(({ reply }) => reply ?? []);
  const costs = replies.flatMap(({ costUsd }) => costUsd ?? []);
  return {
    quality: Object.fromEntries(
      ARTIFACT_GOLDEN_CHECKS.map((check) => [
        check,
        mergeQuizRubricAnswers(
          reviews.flatMap(({ answers }) => answers.get(check) ?? []),
        ),
      ]),
    ),
    questionChecks: reviews.map(({ item, answers }) => ({
      questionIndex: item.questionIndex,
      checks: Object.fromEntries(
        [...answers].map(([check, answer]) => [check, answer.choice]),
      ),
    })),
    // A decision model does not say how the lesson supports the key.
    sourceAssessments: [],
    probabilities: reviews.map(({ item, reply }) => ({
      questionIndex: item.questionIndex,
      checks: reply?.probabilities ?? {},
    })),
    ...(failures.length ? { incomplete: true } : {}),
    model: replies[0]?.model ?? model,
    inputTokens: replies.reduce(
      (total, { inputTokens }) => total + inputTokens,
      0,
    ),
    outputTokens: replies.reduce(
      (total, { outputTokens }) => total + outputTokens,
      0,
    ),
    costUsd: costs.length
      ? costs.reduce((total, cost) => total + cost, 0)
      : undefined,
  };
}
