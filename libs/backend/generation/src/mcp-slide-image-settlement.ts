import { getFirestore, type Transaction } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions/v2';
import { FirestorePaths } from '@study-forge/backend-core/lib/firestore-paths';
import { settleJobUsageReservation } from '@study-forge/backend-core/services/usage-limits-service';
import type { GenerationJob } from './generation-jobs';

const retryDelayMs = 15 * 60 * 1000;
const settlements = () => getFirestore().collection('mcpSlideImageSettlements');

export function trackMcpSlideImageReservation(
  transaction: Transaction,
  job: Pick<GenerationJob, 'id' | 'userId' | 'recordId'>,
  reservationId: string,
): void {
  // Persist the recovery entry in the same transaction as the credit hold.
  transaction.create(settlements().doc(job.id), {
    userId: job.userId,
    recordId: job.recordId,
    reservationId,
    retryAt: Date.now() + retryDelayMs,
  });
}

export async function settleMcpSlideImageReservation(
  jobId: string,
  succeeded: boolean,
): Promise<void> {
  const ref = settlements().doc(jobId);
  const pending = await ref.get();
  if (!pending.exists) return;
  await settleJobUsageReservation({
    userId: pending.get('userId'),
    reservationId: pending.get('reservationId'),
    succeeded,
  });
  // The usage service keeps terminal reservations idempotent if this delete fails.
  await ref.delete();
}

export async function retryMcpSlideImageSettlements(): Promise<void> {
  const now = Date.now();
  const pending = await settlements()
    .where('retryAt', '<=', now)
    .orderBy('retryAt')
    .limit(50)
    .get();

  for (const entry of pending.docs) {
    const userId: unknown = entry.get('userId');
    const recordId: unknown = entry.get('recordId');
    if (typeof userId !== 'string' || typeof recordId !== 'string') {
      logger.error('Invalid slide image settlement entry', { jobId: entry.id });
      continue;
    }

    try {
      // Move entries to the back of the queue even if a job is still running.
      await entry.ref.update({ retryAt: now + retryDelayMs });
      const job = await FirestorePaths.generationJob(userId, entry.id).get();
      const status: unknown = job.get('status');
      if (status === 'completed' || status === 'failed') {
        await settleMcpSlideImageReservation(entry.id, status === 'completed');
      } else if (!job.exists) {
        // Terminal jobs eventually expire. Use the visible deck for old entries.
        const deck = await FirestorePaths.slideDeck(userId, recordId).get();
        await settleMcpSlideImageReservation(
          entry.id,
          deck.get('generationStatus') === 'completed',
        );
      }
    } catch (error) {
      logger.error('Could not retry slide image credit settlement', {
        userId,
        jobId: entry.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
