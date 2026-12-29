import { logger } from 'firebase-functions/v2';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import {
  prepareAgentDeleteRequestSchema,
  approveAgentLibraryChangesRequestSchema,
} from '@shared-types/agent-library-changes';
import { validateVerifiedAuth } from '@study-forge/backend-core/lib/auth';
import {
  prepareAgentDelete as prepareDelete,
  approveAgentLibraryChanges as approveChanges,
  runAgentLibraryChanges as applyChanges,
} from '@study-forge/backend-agent/library-changes/library-change-service';

export const approveAgentLibraryChanges = onCall(
  { region: 'asia-east1', cors: true, timeoutSeconds: 60 },
  async (request) => {
    const userId = await validateVerifiedAuth(request);
    const parsed = approveAgentLibraryChangesRequestSchema.safeParse(
      request.data,
    );
    if (!parsed.success)
      throw new HttpsError(
        'invalid-argument',
        'A thread and proposal ID are required.',
      );
    return approveChanges(userId, parsed.data);
  },
);

/** The job is created atomically with approval. Firestore retries delivery
 * if an instance stops or the worker reports a retryable failure. */
export const runAgentLibraryChanges = onDocumentCreated(
  {
    document:
      'users/{userId}/agentThreads/{threadId}/libraryProposals/{proposalId}/jobs/apply',
    region: 'asia-east1',
    timeoutSeconds: 540,
    retry: true,
  },
  async (event) => {
    const { userId, threadId, proposalId } = event.params;
    try {
      await applyChanges(userId, threadId, proposalId);
    } catch (error) {
      logger.error('Could not finish applying agent library changes', {
        userId,
        threadId,
        proposalId,
        error,
      });
      throw error;
    }
  },
);

export const prepareAgentDelete = onCall(
  { region: 'asia-east1', cors: true, timeoutSeconds: 60 },
  async (request) => {
    const userId = await validateVerifiedAuth(request);
    const parsed = prepareAgentDeleteRequestSchema.safeParse(request.data);
    if (!parsed.success)
      throw new HttpsError(
        'invalid-argument',
        'A stored delete proposal is required.',
      );
    return prepareDelete(userId, parsed.data);
  },
);

export const retryAgentLibraryChanges = onDocumentCreated(
  {
    document:
      'users/{userId}/agentThreads/{threadId}/libraryProposals/{proposalId}/retries/{retryId}',
    region: 'asia-east1',
    timeoutSeconds: 540,
    retry: true,
  },
  async (event) => {
    const { userId, threadId, proposalId } = event.params;
    await applyChanges(userId, threadId, proposalId);
  },
);
