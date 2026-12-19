import type { IProviderAvailableModel } from '@shared-types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { readGeminiConnection } = vi.hoisted(() => ({
  readGeminiConnection: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('../auth/session', () => ({ requireAdminSession: vi.fn() }));
vi.mock('../firebase/admin', () => ({
  getAdminFirestore: () => ({
    collection: () => ({ get: async () => ({ docs: [] }) }),
  }),
}));
vi.mock('./model-settings', () => {
  const unconfigured = async () => ({
    label: 'Other',
    apiKeyConfigured: false,
    supportedModalities: ['text'],
  });
  return {
    readGeminiConnection,
    readMiniMaxConnection: unconfigured,
    readOpenRouterConnection: unconfigured,
    readTogetherConnection: unconfigured,
  };
});

import { validateModalityRoute } from './provider-connections';

const ROUTE = {
  connectionId: 'gemini-primary',
  model: 'gemini-3.5-flash-lite',
};

function mockGemini(
  availableModels: IProviderAvailableModel[],
  apiKeyConfigured = true,
) {
  readGeminiConnection.mockResolvedValue({
    label: 'Primary Gemini',
    apiKeyConfigured,
    supportedModalities: ['text', 'vision', 'transcription'],
    availableModels,
  });
}

const validate = () =>
  validateModalityRoute(ROUTE, 'transcription', 'Spoken scratch pad answer');

describe('validateModalityRoute', () => {
  beforeEach(() => vi.clearAllMocks());

  it('accepts a model synced before its modality existed', async () => {
    mockGemini([
      {
        id: ROUTE.model,
        label: 'Flash Lite',
        supportedModalities: ['text', 'vision'],
      },
    ]);
    await expect(validate()).resolves.toBeUndefined();
  });

  it('accepts a model when the catalog was never synced', async () => {
    mockGemini([]);
    await expect(validate()).resolves.toBeUndefined();
  });

  it('still rejects a connection without credentials', async () => {
    mockGemini([], false);
    await expect(validate()).rejects.toThrow('credentials are not configured');
  });

  it('still rejects a modality the connection cannot serve', async () => {
    mockGemini([]);
    await expect(
      validateModalityRoute(ROUTE, 'decision', 'Prompt diagram check'),
    ).rejects.toThrow('does not support the decision modality');
  });
});
