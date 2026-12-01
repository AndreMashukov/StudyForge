import { createHash } from 'node:crypto';
import { FieldValue, type Transaction } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { FirestorePaths } from '@study-forge/backend-core/lib/firestore-paths';
import {
  reserveUsageCredits,
  settleJobUsageReservation,
  resolveUserUsageLimitsContext,
} from '@study-forge/backend-core/services/usage-limits-service';
import { prepareDailySlideDeckReservation } from '@study-forge/backend-core/services/usage-quota-service';
import { syncIndexSafely } from '@study-forge/backend-directories/directory-item-index';
import { GenerationJobPayloadStorage } from './generation-job-payload-storage';
import {
  buildQueuedJob,
  GenerationJobsService,
  recordRefForGenerationJob,
  type CreateGenerationJobParams,
} from './generation-jobs';
import { enforceExternalDualGenerationRateLimit } from './generation-rate-limit';
import { enqueueGenerationJobTask } from './generation-task-queue';

interface IMcpPendingGeneration {
  kind: CreateGenerationJobParams['kind'];
  artifactKind?: CreateGenerationJobParams['artifactKind'];
  directoryId: string;
  creditKind: Parameters<typeof reserveUsageCredits>[0]['generationKind'];
  payload: object;
  record: (id: string) => object;
  syncIndex: (id: string) => Promise<void>;
  dailySlideDeck?: boolean;
  prepareClaims?: (
    transaction: Transaction,
    jobId: string,
  ) => Promise<() => void>;
}

export async function submitMcpGeneration(options: {
  userId: string;
  limiterKey: string;
  operation: string;
  requestId: string;
  input: object;
  prepare: () => Promise<IMcpPendingGeneration>;
}) {
  const { userId, limiterKey, operation, requestId } = options;
  const hash = (value: unknown) =>
    createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const fingerprint = hash(options.input);
  const submissionRef = FirestorePaths.user(userId)
    .collection('mcpGenerationSubmissions')
    .doc(hash([operation, requestId]));

  async function resume() {
    const submission = await submissionRef.get();
    if (!submission.exists) return undefined;
    if (submission.get('fingerprint') !== fingerprint) {
      throw new HttpsError(
        'already-exists',
        'This request ID was used with different inputs.',
      );
    }
    const jobId: unknown = submission.get('jobId');
    const recordId: unknown = submission.get('recordId');
    if (typeof jobId !== 'string' || typeof recordId !== 'string') {
      throw new Error('Invalid MCP generation submission.');
    }
    const job = await GenerationJobsService.getJob(userId, jobId);
    if (job?.status === 'queued')
      await enqueueGenerationJobTask({ userId, jobId }, true);
    return { recordId, jobId };
  }

  const existing = await resume();
  if (existing) return existing;

  const pending = await options.prepare();
  const jobRef = FirestorePaths.generationJobs(userId).doc();
  const jobId = jobRef.id;
  const recordId = jobId;
  const recordRef = recordRefForGenerationJob(
    userId,
    pending.kind,
    recordId,
    pending.artifactKind,
  );
  const quotaContext = pending.dailySlideDeck
    ? await resolveUserUsageLimitsContext(userId)
    : undefined;
  const payloadStoragePath = await GenerationJobPayloadStorage.saveJson(
    userId,
    jobId,
    pending.payload,
  );
  try {
    await reserveUsageCredits({
      userId,
      generationKind: pending.creditKind,
      onReserve: async (transaction, reservationId) => {
        if ((await transaction.get(submissionRef)).exists) {
          throw new HttpsError(
            'already-exists',
            'This request has already been submitted.',
          );
        }
        const directoryRef = FirestorePaths.directory(
          userId,
          pending.directoryId,
        );
        if (!(await transaction.get(directoryRef)).exists) {
          throw new HttpsError('not-found', 'Directory not found.');
        }
        const keyRef = FirestorePaths.user(userId)
          .collection('apiKeys')
          .doc(limiterKey);
        if ((await transaction.get(keyRef)).get('active') !== true) {
          throw new HttpsError('permission-denied', 'The API key is revoked.');
        }
        const claim = await pending.prepareClaims?.(transaction, jobId);
        const reserveSlot = quotaContext
          ? await prepareDailySlideDeckReservation(quotaContext, transaction)
          : undefined;
        await enforceExternalDualGenerationRateLimit(
          userId,
          limiterKey,
          pending.creditKind,
          transaction,
        );
        claim?.();
        transaction.create(submissionRef, { fingerprint, recordId, jobId });
        transaction.create(recordRef, {
          ...pending.record(recordId),
          generationJobId: jobId,
        });
        transaction.create(jobRef, {
          ...buildQueuedJob({
            kind: pending.kind,
            artifactKind: pending.artifactKind,
            userId,
            directoryId: pending.directoryId,
            recordId,
            jobId,
            payloadStoragePath,
            usageReservationId: reservationId,
            dailySlideDeckReservationId: reserveSlot?.().id,
          }),
          externalSubmission: true,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      },
    });
  } catch (error) {
    const winner = await submissionRef.get();
    if (winner.get('jobId') !== jobId) {
      await GenerationJobPayloadStorage.delete(payloadStoragePath).catch(
        () => undefined,
      );
    }
    const result = await resume();
    if (result) return result;
    throw error;
  }

  await syncIndexSafely('submitMcpGeneration', () =>
    pending.syncIndex(recordId),
  );
  await enqueueGenerationJobTask({ userId, jobId }, true);
  return { recordId, jobId };
}

export async function settleMcpSlideImageReservation(
  userId: string,
  jobId: string,
  succeeded: boolean,
): Promise<void> {
  const job = await FirestorePaths.generationJob(userId, jobId).get();
  const reservationId: unknown = job.get('slideImageUsageReservationId');
  if (typeof reservationId !== 'string') return;
  await settleJobUsageReservation({ userId, reservationId, succeeded });
}
