import { describe, expect, it, vi } from 'vitest';
import { getFirestore } from 'firebase-admin/firestore';
import type { ExternalAuthResult } from '@study-forge/backend-core/lib/api-key-auth';
import { prepareUploadClaims } from './mcp-generation-uploads';

const mocks = vi.hoisted(() => ({
  getAll: vi.fn(),
  update: vi.fn(),
}));

vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({
    collection: () => ({ doc: (id: string) => id }),
    runTransaction: (callback: (transaction: typeof mocks) => unknown) =>
      callback(mocks),
  }),
}));

const auth: ExternalAuthResult = {
  userId: 'user',
  authMethod: 'api-key',
  limiterKey: 'key',
};

function prepareClaims(counts: number[], enforceContextLimit = false) {
  mocks.update.mockClear();
  mocks.getAll.mockResolvedValue(
    counts.map((characterCount) => ({
      data: () => ({
        userId: auth.userId,
        apiKeyId: auth.limiterKey,
        purpose: 'prompt-attachment',
        status: 'ready',
        expiresAt: Date.now() + 60_000,
        characterCount,
      }),
    })),
  );
  return getFirestore().runTransaction((transaction) =>
    prepareUploadClaims(
      transaction,
      auth,
      ['a', 'b'],
      'prompt-attachment',
      'job',
      { enforceContextLimit },
    ),
  );
}

describe('MCP prompt attachment claims', () => {
  it('rejects a combined size over the worker limit without claiming files', async () => {
    await expect(prepareClaims([450_000, 450_000], true)).rejects.toMatchObject(
      { code: 'invalid-argument', message: expect.stringContaining('225000') },
    );
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('accepts the exact worker limit and leaves claims for the caller to apply', async () => {
    const claim = await prepareClaims([450_000, 350_000], true);
    expect(mocks.update).not.toHaveBeenCalled();
    claim();
    expect(mocks.update).toHaveBeenCalledTimes(2);
  });

  it('allows larger context for workflows without the direct-route limit', async () => {
    await expect(prepareClaims([450_000, 450_000])).resolves.toBeTypeOf(
      'function',
    );
  });
});
