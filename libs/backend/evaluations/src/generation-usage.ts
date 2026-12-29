import { z } from 'zod';
import type {
  IArtifactEvaluation,
  IArtifactEvaluationGenerationUsage,
} from '@shared-types/artifact-evaluations';
import { listProviderCalls } from '@study-forge/backend-billing/provider-cost/provider-cost-ledger-service';
import { formatGenerationModelLabel } from '@study-forge/backend-llm/llm/generation-model-usage';
import { calculateProviderCostUsd } from '@study-forge/provider-pricing';

const tokenCountSchema = z.number().int().nonnegative().default(0);
const providerCallSchema = z.object({
  providerKind: z.string(),
  usage: z.object({
    inputTokens: tokenCountSchema,
    cachedInputTokens: tokenCountSchema,
    outputTokens: tokenCountSchema,
    reasoningTokens: tokenCountSchema,
  }),
  rateSnapshot: z
    .object({
      meter: z.enum(['token', 'image_megapixel', 'embedding_token']),
      inputUsdPer1M: z.number().optional(),
      outputUsdPer1M: z.number().optional(),
      cachedInputUsdPer1M: z.number().optional(),
      source: z.enum(['firestore_catalog', 'fallback_catalog']),
    })
    .optional(),
});
const modelCallSchema = z.object({
  providerKind: z.enum(['gemini', 'openrouter', 'minimax', 'together']),
  model: z.string().min(1),
  createdAt: z.string(),
  callSequence: z.number().default(0),
});

export interface IGenerationCalls {
  usage: IArtifactEvaluationGenerationUsage;
  generationModel?: string;
}

/**
 * Totals the ledger rows of one generation. The stored costUsd is not used: it
 * adds reasoning tokens to output tokens, which already include them for every
 * provider except Gemini.
 */
export function summarizeGenerationUsage(
  rows: readonly unknown[],
): IArtifactEvaluationGenerationUsage | undefined {
  if (!rows.length) return undefined;
  const total: IArtifactEvaluationGenerationUsage = {
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    costUsd: 0,
    calls: rows.length,
    unpricedCalls: 0,
  };
  for (const row of rows) {
    const call = providerCallSchema.safeParse(row).data;
    if (!call) {
      total.unpricedCalls += 1;
      continue;
    }
    const { inputTokens, cachedInputTokens, reasoningTokens } = call.usage;
    const outputTokens =
      call.usage.outputTokens +
      (call.providerKind === 'gemini' ? reasoningTokens : 0);
    total.inputTokens += inputTokens;
    total.cachedInputTokens += cachedInputTokens;
    total.outputTokens += outputTokens;
    total.reasoningTokens += reasoningTokens;
    const costUsd = call.rateSnapshot
      ? calculateProviderCostUsd({
          units: { inputTokens, cachedInputTokens, outputTokens },
          rate: call.rateSnapshot,
        })
      : null;
    if (costUsd === null) total.unpricedCalls += 1;
    else total.costUsd += costUsd;
  }
  return total;
}

/** The generator makes the first call. Later ones can come from the critic. */
export function findGenerationModel(
  rows: readonly unknown[],
): string | undefined {
  const [first] = rows
    .flatMap((row) => modelCallSchema.safeParse(row).data ?? [])
    .sort(
      (a, b) =>
        a.createdAt.localeCompare(b.createdAt) ||
        a.callSequence - b.callSequence,
    );
  return (
    first &&
    formatGenerationModelLabel({
      providerType: first.providerKind,
      model: first.model,
    })
  );
}

export async function readGenerationCalls({
  userId,
  jobId,
  recordId,
}: Pick<IArtifactEvaluation, 'userId' | 'jobId' | 'recordId'>): Promise<
  IGenerationCalls | undefined
> {
  const rows = jobId
    ? await listProviderCalls(userId, 'jobId', jobId)
    : await listProviderCalls(userId, 'recordId', recordId);
  const usage = summarizeGenerationUsage(rows);
  return usage && { usage, generationModel: findGenerationModel(rows) };
}
