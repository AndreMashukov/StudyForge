import { z } from 'zod';
import type { IArtifactEvaluationAnswer } from '@shared-types/artifact-evaluations';
import type { DiagramQuizRubricWording } from '@shared-types/diagram-quiz-rubric-wording';

export interface IEvaluationReference {
  step: string;
  runId?: string;
  questionIndex?: number;
}
export interface IEvaluationMessage {
  role: 'user' | 'assistant';
  content: string;
}
export interface IEvaluationQuestion {
  type: 'choice';
  instructions: string;
  criteria: Record<string, string>;
}
/** What one evaluator call used, as reported by OpenRouter. */
export interface IEvaluatorUsage {
  inputTokens: number;
  outputTokens: number;
  costUsd?: number;
}
/** What an experiment changes about a review. Evaluations use the shipped values. */
export interface IRubricReviewOptions {
  wording?: DiagramQuizRubricWording;
  /**
   * Called with the cost of every reply that states one, before the reply is checked. The result
   * leaves out what an unusable reply cost.
   */
  onCost?: (costUsd: number) => void;
}

const replyCostSchema = z.object({
  usage: z.object({ cost: z.number().nonnegative() }),
});

export function reportReplyCost(
  body: unknown,
  onCost: IRubricReviewOptions['onCost'],
): void {
  const reply = replyCostSchema.safeParse(body);
  if (reply.success) onCost?.(reply.data.usage.cost);
}

export function choice(
  instructions: string,
  criteria: Record<string, string>,
): IEvaluationQuestion {
  return { type: 'choice', instructions, criteria };
}

const responseSchema = z.object({
  answers: z.record(
    z.string(),
    z.object({
      choice: z.string(),
      confidence: z.number().min(0).max(1).nullish(),
      evidence: z
        .array(
          z.object({
            sources: z
              .array(z.object({ path: z.array(z.unknown()).optional() }))
              .optional(),
          }),
        )
        .optional(),
    }),
  ),
  usage: z
    .object({
      input_tokens: z.number().int().nonnegative().optional(),
      output_tokens: z.number().int().nonnegative().nullish(),
      cost: z.number().nonnegative().nullish(),
    })
    .optional(),
});

export interface IEvaluationYesNoQuestion {
  type: 'noul';
  instructions: string;
  criteria: { true: string; false: string };
}
const probabilityResponseSchema = responseSchema.pick({ usage: true }).extend({
  model: z.string().optional(),
  answers: z.record(z.string(), z.unknown()),
});
const probabilityAnswerSchema = z.object({
  type: z.literal('noul'),
  noul: z.number().min(0).max(1),
});

export function redactEvaluationText(text: string): string {
  return text
    .replace(/\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b/g, '[email]')
    .replace(/\b(?:sk-or-v1-|sk-proj-|lsv2_pt_|AIza)[A-Za-z0-9_-]{16,}\b/g, '[credential]');
}

/** Never send provider configuration or account metadata to the evaluator. */
export function evaluationMessage(
  role: IEvaluationMessage['role'],
  value: unknown,
): IEvaluationMessage {
  const content = JSON.stringify(value, (key, item: unknown) => {
    if (
      /^(userId|directoryId|recordId|jobId|documentIds|appliedRuleIds|authorization|apiKey|providerApiKey)$/i.test(
        key,
      )
    )
      return undefined;
    return typeof item === 'string' ? redactEvaluationText(item) : item;
  });
  return { role, content };
}

export async function requestEvaluationDecisions(
  apiKey: string,
  model: string,
  state: IEvaluationMessage[],
  refs: IEvaluationReference[],
  questions: Record<string, IEvaluationQuestion>,
): Promise<
  IEvaluatorUsage & { answers: Record<string, IArtifactEvaluationAnswer> }
> {
  if (!apiKey.trim()) throw new Error('Evaluation provider key is unavailable');
  const response = await fetch('https://openrouter.ai/api/v1/decisions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ model, state, questions }),
    signal: AbortSignal.timeout(100_000),
  });
  if (!response.ok)
    throw new Error(`Evaluation provider HTTP ${response.status}`);
  const body = responseSchema.safeParse(await response.json());
  if (!body.success) throw new Error('Invalid evaluator response');
  const answers: Record<string, IArtifactEvaluationAnswer> = {};
  for (const [key, question] of Object.entries(questions)) {
    const answer = body.data.answers[key];
    if (
      !answer ||
      !Object.prototype.hasOwnProperty.call(question.criteria, answer.choice)
    )
      throw new Error('Evaluator response omitted an expected choice');
    const evidence: IEvaluationReference[] = [];
    for (const span of answer.evidence ?? []) {
      for (const source of span.sources ?? []) {
        const index = source.path?.[0];
        if (
          typeof index === 'number' &&
          Number.isInteger(index) &&
          refs[index] &&
          !evidence.includes(refs[index])
        )
          evidence.push(refs[index]);
      }
    }
    answers[key] = {
      choice: answer.choice,
      confidence: answer.confidence ?? null,
      evidence,
    };
  }
  const usage = body.data.usage;
  return {
    answers,
    inputTokens: usage?.input_tokens ?? 0,
    outputTokens: usage?.output_tokens ?? 0,
    costUsd: usage?.cost ?? undefined,
  };
}

/**
 * Asks a decision model yes/no questions and returns the probability of yes for each one. A question
 * it refused or did not answer is left out.
 */
export async function requestEvaluationProbabilities(
  apiKey: string,
  model: string,
  state: IEvaluationMessage[],
  questions: Record<string, IEvaluationYesNoQuestion>,
  onCost?: IRubricReviewOptions['onCost'],
): Promise<
  IEvaluatorUsage & { model: string; probabilities: Record<string, number> }
> {
  if (!apiKey.trim()) throw new Error('Evaluation provider key is unavailable');
  const response = await fetch('https://openrouter.ai/api/v1/decisions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ model, state, questions }),
    signal: AbortSignal.timeout(100_000),
  });
  if (!response.ok)
    throw new Error(`Evaluation provider HTTP ${response.status}`);
  const reply: unknown = await response.json();
  reportReplyCost(reply, onCost);
  const body = probabilityResponseSchema.safeParse(reply);
  if (!body.success) throw new Error('Invalid evaluator response');
  const probabilities: Record<string, number> = {};
  for (const key of Object.keys(questions)) {
    const answer = probabilityAnswerSchema.safeParse(body.data.answers[key]);
    if (answer.success) probabilities[key] = answer.data.noul;
  }
  const usage = body.data.usage;
  return {
    model: body.data.model ?? model,
    probabilities,
    inputTokens: usage?.input_tokens ?? 0,
    outputTokens: usage?.output_tokens ?? 0,
    costUsd: usage?.cost ?? undefined,
  };
}
