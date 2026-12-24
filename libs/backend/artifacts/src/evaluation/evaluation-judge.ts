import { z } from 'zod';
import type { IArtifactEvaluationAnswer } from '@shared-types';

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
    .object({ input_tokens: z.number().int().nonnegative().optional() })
    .optional(),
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
): Promise<{
  answers: Record<string, IArtifactEvaluationAnswer>;
  inputTokens: number;
}> {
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
  return { answers, inputTokens: body.data.usage?.input_tokens ?? 0 };
}
