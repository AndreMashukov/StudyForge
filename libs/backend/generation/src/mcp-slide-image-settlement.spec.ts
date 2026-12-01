import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  retryMcpSlideImageSettlements,
  settleMcpSlideImageReservation,
} from './mcp-slide-image-settlement';

const mocks = vi.hoisted(() => ({
  found: true,
  jobStatus: 'completed',
  settle: vi.fn(),
  postpone: vi.fn(),
  remove: vi.fn(),
}));

vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({
    collection: () => {
      const data = {
        userId: 'owner',
        reservationId: 'reservation',
        recordId: 'deck',
      };
      const ref = {
        get: async () => ({
          exists: mocks.found,
          get: (key: keyof typeof data) => data[key],
        }),
        update: mocks.postpone,
        delete: mocks.remove,
      };
      const query = {
        orderBy: () => query,
        limit: () => query,
        get: async () => ({
          docs: mocks.found ? [{ ...(await ref.get()), id: 'job', ref }] : [],
        }),
      };
      return { doc: () => ref, where: () => query };
    },
  }),
}));
vi.mock('@study-forge/backend-core/lib/firestore-paths', () => ({
  FirestorePaths: {
    generationJob: () => ({
      get: async () => ({ exists: true, get: () => mocks.jobStatus }),
    }),
  },
}));
vi.mock('@study-forge/backend-core/services/usage-limits-service', () => ({
  settleJobUsageReservation: mocks.settle,
}));

describe('MCP slide image settlement recovery', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.found = true;
    mocks.jobStatus = 'completed';
    mocks.remove.mockImplementation(async () => {
      mocks.found = false;
    });
  });

  it('keeps a failed credit hold settlement available for scheduled recovery', async () => {
    mocks.settle.mockRejectedValueOnce(new Error('Firestore unavailable'));

    await expect(settleMcpSlideImageReservation('job', true)).rejects.toThrow(
      'Firestore unavailable',
    );
    expect(mocks.remove).not.toHaveBeenCalled();

    await retryMcpSlideImageSettlements();

    expect(mocks.settle).toHaveBeenLastCalledWith({
      userId: 'owner',
      reservationId: 'reservation',
      succeeded: true,
    });
    expect(mocks.remove).toHaveBeenCalledOnce();
    await settleMcpSlideImageReservation('job', true);
    expect(mocks.settle).toHaveBeenCalledTimes(2);
  });

  it('postpones active jobs and refunds failed terminal jobs', async () => {
    mocks.jobStatus = 'processing';
    await retryMcpSlideImageSettlements();
    expect(mocks.postpone).toHaveBeenCalledOnce();
    expect(mocks.settle).not.toHaveBeenCalled();

    mocks.jobStatus = 'failed';
    await retryMcpSlideImageSettlements();
    expect(mocks.settle).toHaveBeenCalledWith({
      userId: 'owner',
      reservationId: 'reservation',
      succeeded: false,
    });
    expect(mocks.remove).toHaveBeenCalledOnce();
  });
});
