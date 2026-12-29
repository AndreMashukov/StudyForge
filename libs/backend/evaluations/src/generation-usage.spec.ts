import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ listProviderCalls: vi.fn() }));
vi.mock('@study-forge/backend-billing/provider-cost/provider-cost-ledger-service', () => ({
  listProviderCalls: mocks.listProviderCalls,
}));

import {
  findGenerationModel,
  readGenerationCalls,
  summarizeGenerationUsage,
} from './generation-usage';

const call = {
  providerKind: 'together',
  usage: {
    inputTokens: 1_000_000,
    cachedInputTokens: 400_000,
    outputTokens: 500_000,
    reasoningTokens: 300_000,
    totalTokens: 1_500_000,
  },
  rateSnapshot: {
    meter: 'token',
    inputUsdPer1M: 1,
    outputUsdPer1M: 2,
    cachedInputUsdPer1M: 0.1,
    source: 'firestore_catalog',
  },
  // The ledger bills these reasoning tokens twice.
  costUsd: 2.24,
  costKnown: true,
  status: 'ok',
};

describe('generation usage', () => {
  it('bills reasoning tokens once when output tokens already include them', () => {
    const usage = summarizeGenerationUsage([call]);
    expect(usage).toMatchObject({
      inputTokens: 1_000_000,
      cachedInputTokens: 400_000,
      outputTokens: 500_000,
      reasoningTokens: 300_000,
      calls: 1,
      unpricedCalls: 0,
    });
    // 600k uncached at $1, 400k cached at $0.10, 500k output at $2.
    expect(usage?.costUsd).toBeCloseTo(1.64, 10);
  });

  it('adds reasoning tokens to output for Gemini, which reports them separately', () => {
    const usage = summarizeGenerationUsage([
      { ...call, providerKind: 'gemini' },
    ]);
    expect(usage).toMatchObject({
      outputTokens: 800_000,
      reasoningTokens: 300_000,
    });
    expect(usage?.costUsd).toBeCloseTo(2.24, 10);
  });

  it('keeps counting when a call has no usage, no rate or an unknown shape', () => {
    const usage = summarizeGenerationUsage([
      call,
      { providerKind: 'together', usage: {}, status: 'timeout' },
      { ...call, rateSnapshot: undefined },
      null,
    ]);
    expect(usage).toMatchObject({
      inputTokens: 2_000_000,
      outputTokens: 1_000_000,
      calls: 4,
      unpricedCalls: 3,
    });
    expect(usage?.costUsd).toBeCloseTo(1.64, 10);
  });

  it('names the model that made the first call, even if that call failed', () => {
    const generator = {
      providerKind: 'together',
      model: 'vendor/generator',
      createdAt: '2026-12-01T00:00:00.000Z',
      callSequence: 8,
      status: 'timeout',
    };
    const critic = {
      ...generator,
      providerKind: 'openrouter',
      model: 'vendor/critic',
    };
    expect(
      findGenerationModel([
        { ...critic, createdAt: '2026-12-01T00:01:00.000Z', callSequence: 1 },
        { ...critic, callSequence: 9 },
        generator,
      ]),
    ).toBe('Together: vendor/generator');
    expect(findGenerationModel([])).toBeUndefined();
  });

  it('reads by job, or by record for a generation that had none', async () => {
    mocks.listProviderCalls.mockResolvedValueOnce([
      { ...call, model: 'vendor/generator', createdAt: '2026-12-01T00:00:00Z' },
    ]);
    const generation = await readGenerationCalls({
      userId: 'user',
      jobId: 'job',
      recordId: 'quiz',
    });
    expect(generation?.usage.calls).toBe(1);
    expect(generation?.generationModel).toBe('Together: vendor/generator');
    expect(mocks.listProviderCalls).toHaveBeenLastCalledWith(
      'user',
      'jobId',
      'job',
    );

    mocks.listProviderCalls.mockResolvedValueOnce([]);
    expect(
      await readGenerationCalls({ userId: 'user', recordId: 'quiz' }),
    ).toBeUndefined();
    expect(mocks.listProviderCalls).toHaveBeenLastCalledWith(
      'user',
      'recordId',
      'quiz',
    );
  });
});
