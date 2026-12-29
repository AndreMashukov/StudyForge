import { describe, expect, it } from 'vitest';
import type { IArtifactEvaluationResult } from '@shared-types/artifact-evaluations';
import {
  describeCalls,
  describeTokens,
  formatAverageCost,
  formatCost,
  formatDuration,
  formatMedianDuration,
  formatTokens,
  formatUsd,
} from './generation-metrics';

const usage = {
  inputTokens: 26_980,
  cachedInputTokens: 0,
  outputTokens: 52_566,
  reasoningTokens: 47_991,
  costUsd: 0.0303,
  calls: 7,
  unpricedCalls: 0,
};
const timedOut = {
  ...usage,
  inputTokens: 0,
  outputTokens: 0,
  reasoningTokens: 0,
  costUsd: 0,
  calls: 1,
  unpricedCalls: 1,
};

function result(
  fields: Partial<IArtifactEvaluationResult>,
): IArtifactEvaluationResult {
  return {
    verdict: 'pass',
    traceStatus: 'available',
    sourceStatus: 'original',
    questionCount: 0,
    optionCount: 0,
    gateFailures: [],
    sanitizerChanged: false,
    gatesChecked: true,
    questions: [],
    quality: {},
    trajectory: {},
    inputTokens: 0,
    issues: [],
    ...fields,
  };
}

describe('generation metrics', () => {
  it('formats one generation', () => {
    expect(formatDuration(41_600)).toBe('42s');
    expect(formatDuration(163_000)).toBe('2m 43s');
    expect(formatDuration(119_700)).toBe('2m 0s');
    expect(formatTokens(usage)).toBe('79.5K');
    expect(formatCost(usage)).toBe('$0.0303');
    expect(describeTokens(usage)).toBe(
      '26,980 in · 52,566 out, including 47,991 reasoning',
    );
    expect(describeTokens({ ...usage, reasoningTokens: 0 })).toBe(
      '26,980 in · 52,566 out',
    );
    expect(describeCalls(usage)).toBe('7 model calls');
  });

  it('separates a free call, a minimum and an unknown value', () => {
    expect(formatUsd(0)).toBe('$0.00');
    expect(formatCost({ ...usage, unpricedCalls: 2 })).toBe('≥ $0.0303');
    for (const text of [
      formatCost(timedOut),
      formatCost(),
      formatDuration(),
      formatUsd(),
    ])
      expect(text).toBe('—');
    expect(formatTokens(timedOut)).toBeUndefined();
    expect(formatTokens()).toBeUndefined();
    expect(describeTokens(timedOut)).toBe('Not recorded');
    expect(describeTokens()).toBe('Not recorded');
    expect(describeCalls(timedOut)).toBe(
      '1 model call, 1 without a known cost',
    );
    expect(describeCalls()).toBe('Not recorded');
  });

  it('averages cost and takes the median time, skipping evaluations without them', () => {
    const results = [
      result({ generationUsage: usage, generationDurationMs: 60_000 }),
      result({
        generationUsage: { ...usage, costUsd: 0.5 },
        generationDurationMs: 900_000,
      }),
      result({ generationUsage: timedOut, generationDurationMs: 120_000 }),
      result({}),
      undefined,
    ];
    expect(formatAverageCost(results)).toBe('$0.2652');
    expect(formatMedianDuration(results)).toBe('2m 0s');
    expect(formatMedianDuration(results.slice(0, 2))).toBe('8m 0s');
    expect(
      formatAverageCost([
        result({ generationUsage: { ...usage, unpricedCalls: 1 } }),
      ]),
    ).toBe('≥ $0.0303');
    expect(formatAverageCost([])).toBe('—');
    expect(formatMedianDuration([])).toBe('—');
  });
});
