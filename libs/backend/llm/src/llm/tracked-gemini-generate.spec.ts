import { ApiError, GoogleGenAI } from '@google/genai';
import { expect, it, vi } from 'vitest';

const traced = vi.hoisted(() => ({ errors: [] as unknown[] }));

vi.mock('@study-forge/backend-billing/provider-cost/provider-cost-context', () => ({
  getProviderCostContext: () => undefined,
}));
vi.mock('@study-forge/backend-billing/provider-cost/provider-usage-normalizer', () => ({
  normalizeGeminiUsageMetadata: () => null,
}));
vi.mock('@study-forge/backend-billing/provider-cost/provider-cost-recorder', () => ({
  recordLlmProviderResult: async () => undefined,
}));
// Records what a trace would see: errors that leave the traced function.
vi.mock('@study-forge/backend-core/services/langsmith-tracing', () => ({
  withLangSmithTrace:
    (run: (...args: unknown[]) => Promise<unknown>) =>
    async (...args: unknown[]) => {
      try {
        return await run(...args);
      } catch (error) {
        traced.errors.push(error);
        throw error;
      }
    },
}));

import { trackedGeminiTranscribe } from './tracked-gemini-generate';

it('keeps the provider’s message out of the trace of a failed transcription', async () => {
  const client = new GoogleGenAI({ apiKey: 'key' });
  vi.spyOn(client.models, 'generateContent').mockRejectedValue(
    new ApiError({ status: 400, message: 'Bad input: VOICE um lipids' }),
  );
  await expect(
    trackedGeminiTranscribe(client, { model: 'gemini', contents: [] }),
  ).rejects.toMatchObject({ name: 'GeminiCallError', status: 400 });

  expect(traced.errors).toHaveLength(1);
  const [error] = traced.errors;
  if (!(error instanceof Error)) throw new Error('Expected an error');
  expect(
    `${error.message} ${error.stack} ${String(error.cause)}`,
  ).not.toContain('VOICE');
});
