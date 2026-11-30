import { createHash } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import type {
  CreateDocumentRequest,
  IDocumentAgentJobPayload,
} from '@shared-types';
import { FirestorePaths } from '@study-forge/backend-core/lib/firestore-paths';
import { reserveUsageCredits } from '@study-forge/backend-core/services/usage-limits-service';
import { directoryService } from '@study-forge/backend-directories/directory';
import {
  syncDocumentDirectoryIndex,
  syncIndexSafely,
} from '@study-forge/backend-directories/directory-item-index';
import { DocumentCrudService } from '@study-forge/backend-documents/document-crud';
import { enqueueGenerationJob } from './generation-enqueue';
import { GenerationJobPayloadStorage } from './generation-job-payload-storage';
import { buildQueuedJob, GenerationJobsService } from './generation-jobs';
import {
  enforceExternalDualGenerationLimits,
  refundUsageReservationSafe,
} from './generation-limits';
import { enforceExternalDualGenerationRateLimit } from './generation-rate-limit';
import { enqueueGenerationJobTask } from './generation-task-queue';

const CREDIT_KIND = 'documentFromPrompt';
const JOB_KIND = 'documentFromContent';

export function submitExternalDocument(
  userId: string,
  limiterKey: string,
  input: CreateDocumentRequest,
  requestId?: string,
): Promise<{ documentId: string; jobId: string }> {
  const payload: IDocumentAgentJobPayload = {
    sourceKind: 'content',
    title: input.title,
    description: input.description,
    tags: input.tags,
    sourceText: input.content,
  };
  return requestId === undefined
    ? submitRestDocument(userId, limiterKey, input, payload)
    : submitRetryableDocument(userId, limiterKey, input, payload, requestId);
}

async function submitRestDocument(
  userId: string,
  limiterKey: string,
  input: CreateDocumentRequest,
  payload: IDocumentAgentJobPayload,
): Promise<{ documentId: string; jobId: string }> {
  const reservation = await enforceExternalDualGenerationLimits(
    userId,
    limiterKey,
    CREDIT_KIND,
  );
  let documentId: string | undefined;
  try {
    documentId = await DocumentCrudService.createPendingDocument(userId, {
      directoryId: input.directoryId,
      title: input.title,
      description: input.description,
      sourceType: input.sourceType,
      tags: input.tags,
    });
    const jobId = await enqueueGenerationJob({
      userId,
      directoryId: input.directoryId,
      recordId: documentId,
      kind: JOB_KIND,
      payload,
      usageReservationId: reservation.id,
    });
    return { documentId, jobId };
  } catch (error) {
    if (documentId) {
      const message = error instanceof Error ? error.message : String(error);
      await DocumentCrudService.failPendingDocument(
        userId,
        documentId,
        message,
      ).catch(() => undefined);
    }
    await refundUsageReservationSafe(userId, reservation.id);
    throw error;
  }
}

async function submitRetryableDocument(
  userId: string,
  limiterKey: string,
  input: CreateDocumentRequest,
  payload: IDocumentAgentJobPayload,
  requestId: string,
): Promise<{ documentId: string; jobId: string }> {
  const key = createHash('sha256').update(requestId).digest('hex');
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([input.directoryId, input.sourceType, payload]))
    .digest('hex');
  const submissionRef = FirestorePaths.user(userId)
    .collection('externalDocumentSubmissions')
    .doc(key);
  const documentRef = FirestorePaths.documents(userId).doc();
  const jobRef = FirestorePaths.generationJobs(userId).doc();

  const resume = async () => {
    const submission = await submissionRef.get();
    if (!submission.exists) {
      return;
    }
    if (submission.get('fingerprint') !== fingerprint) {
      throw new HttpsError(
        'already-exists',
        'This request ID was used with different notes or settings.',
      );
    }
    const jobId: unknown = submission.get('jobId');
    const documentId: unknown = submission.get('documentId');
    if (typeof jobId !== 'string' || typeof documentId !== 'string') {
      throw new Error('Invalid external document submission.');
    }
    const job = await GenerationJobsService.getJob(userId, jobId);
    if (job?.status === 'queued') {
      await enqueueGenerationJobTask({ userId, jobId }, true);
    }
    return { documentId, jobId };
  };

  const existing = await resume();
  if (existing) {
    return existing;
  }

  const directory = await directoryService.getDirectory(
    userId,
    input.directoryId,
  );
  if (!directory) {
    throw new HttpsError('not-found', 'Directory not found.');
  }

  let payloadStoragePath: string | undefined;
  try {
    const storedPayload = await GenerationJobPayloadStorage.saveJson(
      userId,
      jobRef.id,
      payload,
    );
    payloadStoragePath = storedPayload;
    const document = DocumentCrudService.buildPendingDocument(
      userId,
      documentRef.id,
      input,
    );

    // Publish the request, credit hold, document, and job together so even an
    // interrupted submission can resume dispatch without repeating a write.
    await reserveUsageCredits({
      userId,
      generationKind: CREDIT_KIND,
      onReserve: async (transaction, reservationId) => {
        if ((await transaction.get(submissionRef)).exists) {
          throw new HttpsError(
            'already-exists',
            'This request has already been submitted.',
          );
        }
        await enforceExternalDualGenerationRateLimit(
          userId,
          limiterKey,
          CREDIT_KIND,
          transaction,
        );
        transaction.create(submissionRef, {
          fingerprint,
          documentId: documentRef.id,
          jobId: jobRef.id,
          reservationId,
        });
        transaction.create(documentRef, {
          ...document,
          generationJobId: jobRef.id,
        });
        transaction.create(jobRef, {
          ...buildQueuedJob({
            userId,
            directoryId: input.directoryId,
            recordId: documentRef.id,
            jobId: jobRef.id,
            kind: JOB_KIND,
            payloadStoragePath: storedPayload,
            usageReservationId: reservationId,
          }),
          externalSubmission: true,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      },
    });
  } catch (error) {
    const submission = await submissionRef.get();
    if (payloadStoragePath && submission.get('jobId') !== jobRef.id) {
      await GenerationJobPayloadStorage.delete(payloadStoragePath).catch(
        () => undefined,
      );
    }
    if (submission.exists) {
      const result = await resume();
      if (result) return result;
    }
    throw error;
  }

  await syncIndexSafely('submitExternalDocument', () =>
    syncDocumentDirectoryIndex(userId, documentRef.id),
  );
  await enqueueGenerationJobTask({ userId, jobId: jobRef.id }, true);
  return { documentId: documentRef.id, jobId: jobRef.id };
}
