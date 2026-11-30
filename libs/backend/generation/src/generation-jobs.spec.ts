import { describe, expect, it, vi } from 'vitest';
import { Timestamp } from 'firebase-admin/firestore';
import { GenerationJobsService, type GenerationJob } from './generation-jobs';
import { STALE_ORPHAN_PENDING_MS } from './generation-stale';

const { jobRef, runTransaction, stageRefund } = vi.hoisted(() => {
  const runTransaction = vi.fn();
  return {
    jobRef: { firestore: { runTransaction } },
    runTransaction,
    stageRefund: vi.fn(),
  };
});

vi.mock('@study-forge/backend-core/lib/firestore-paths', () => ({
  FirestorePaths: { generationJob: () => jobRef },
}));

vi.mock('@study-forge/backend-core/services/usage-limits-service', () => ({
  stageUsageReservationRefund: stageRefund,
}));

describe('GenerationJobsService.markFailedIfStale', () => {
  it('leaves an external job eligible for the next sweep when its refund fails', async () => {
    const now = Date.now();
    const job: GenerationJob = {
      id: 'job',
      userId: 'learner',
      directoryId: 'directory',
      recordId: 'document',
      kind: 'documentFromContent',
      status: 'queued',
      attempts: 0,
      payloadStoragePath: 'payload.json',
      externalSubmission: true,
      usageReservationId: 'reservation',
      updatedAt: Timestamp.fromMillis(now - STALE_ORPHAN_PENDING_MS),
    };
    const transaction = {
      get: vi
        .fn()
        .mockResolvedValue({ id: job.id, exists: true, data: () => job }),
      update: vi.fn(),
    };
    runTransaction.mockImplementation((run) => run(transaction));
    const finalizeRefund = vi.fn().mockResolvedValue(undefined);
    stageRefund.mockRejectedValueOnce(new Error('Firestore unavailable'));
    stageRefund.mockResolvedValueOnce(finalizeRefund);

    const sweep = () =>
      GenerationJobsService.markFailedIfStale(
        job.userId,
        job.id,
        'Timed out',
        now,
      );

    await expect(sweep()).rejects.toThrow('Firestore unavailable');
    expect(transaction.update).not.toHaveBeenCalled();
    expect(finalizeRefund).not.toHaveBeenCalled();

    await expect(sweep()).resolves.toEqual(job);
    expect(stageRefund).toHaveBeenLastCalledWith(
      transaction,
      job.userId,
      job.usageReservationId,
    );
    expect(transaction.update).toHaveBeenCalledWith(
      jobRef,
      expect.objectContaining({ status: 'failed' }),
    );
    expect(finalizeRefund).toHaveBeenCalledOnce();
  });
});
