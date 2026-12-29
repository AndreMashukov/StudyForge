import type {
  IArtifactEvaluationGenerationUsage,
  IArtifactEvaluationResult,
} from '@shared-types/artifact-evaluations';

const UNKNOWN = '—';
const NOT_RECORDED = 'Not recorded';
const count = new Intl.NumberFormat('en-US');
const usd = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 4,
});
const compact = new Intl.NumberFormat('en-US', {
  notation: 'compact',
  maximumFractionDigits: 1,
});

type EvaluationResults = readonly (IArtifactEvaluationResult | undefined)[];

export function formatUsd(value?: number, isMinimum = false): string {
  if (value === undefined) return UNKNOWN;
  return `${isMinimum ? '≥ ' : ''}${usd.format(value)}`;
}

export function formatDuration(ms?: number): string {
  if (ms === undefined) return UNKNOWN;
  const seconds = Math.round(ms / 1000);
  return seconds < 60
    ? `${seconds}s`
    : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export function formatTokens(
  usage?: IArtifactEvaluationGenerationUsage,
): string | undefined {
  const total = usage ? usage.inputTokens + usage.outputTokens : 0;
  return total ? compact.format(total) : undefined;
}

export function describeTokens(
  usage?: IArtifactEvaluationGenerationUsage,
): string {
  if (!usage || !formatTokens(usage)) return NOT_RECORDED;
  const { inputTokens, outputTokens, reasoningTokens } = usage;
  const reasoning = reasoningTokens
    ? `, including ${count.format(reasoningTokens)} reasoning`
    : '';
  return `${count.format(inputTokens)} in · ${count.format(outputTokens)} out${reasoning}`;
}

export function describeCalls(
  usage?: IArtifactEvaluationGenerationUsage,
): string {
  if (!usage) return NOT_RECORDED;
  const { calls, unpricedCalls } = usage;
  const unpriced = unpricedCalls
    ? `, ${unpricedCalls} without a known cost`
    : '';
  return `${calls} model ${calls === 1 ? 'call' : 'calls'}${unpriced}`;
}

/** False when no call has a known cost. */
export function hasCost({
  calls,
  unpricedCalls,
}: IArtifactEvaluationGenerationUsage): boolean {
  return unpricedCalls < calls;
}

/** The cost is a minimum when some of the calls have no known cost. */
export function formatCost(usage?: IArtifactEvaluationGenerationUsage): string {
  return usage && hasCost(usage)
    ? formatUsd(usage.costUsd, usage.unpricedCalls > 0)
    : UNKNOWN;
}

export function formatAverageCost(results: EvaluationResults): string {
  const usages = results
    .flatMap((result) => result?.generationUsage ?? [])
    .filter(hasCost);
  if (!usages.length) return UNKNOWN;
  return formatUsd(
    usages.reduce((total, { costUsd }) => total + costUsd, 0) / usages.length,
    usages.some(({ unpricedCalls }) => unpricedCalls > 0),
  );
}

export function formatMedianDuration(results: EvaluationResults): string {
  const sorted = results
    .flatMap((result) => result?.generationDurationMs ?? [])
    .sort((a, b) => a - b);
  if (!sorted.length) return UNKNOWN;
  const last = sorted.length - 1;
  return formatDuration(
    (sorted[Math.floor(last / 2)] + sorted[Math.ceil(last / 2)]) / 2,
  );
}
