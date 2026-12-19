import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
import { validateVerifiedAuth } from '@study-forge/backend-core/lib/auth';
import { throwCallableError } from '@study-forge/backend-core/lib/callable-error';
import { DocumentCrudService } from '@study-forge/backend-documents/document-crud';
import { saveScratchPadAttempt } from '@study-forge/backend-documents/scratch-pad/scratch-pad-notes';
import {
  saveScratchPadAnswerRequestSchema,
  type SaveScratchPadAnswerResponse,
} from '@shared-types';

/**
 * Retries saving an already graded answer to Notes. Nothing is graded or charged.
 * The score comes back from the client, which is safe because it only ever appears
 * in the learner's own private note.
 */
export const saveScratchPadAnswer = onCall(
  {
    region: 'asia-east1',
    cors: true,
  },
  async (request) => {
    try {
      const userId = await validateVerifiedAuth(request);
      const parsed = saveScratchPadAnswerRequestSchema.safeParse(request.data);
      if (!parsed.success) {
        throw new HttpsError('invalid-argument', 'Invalid scratch pad answer.');
      }
      const { documentId, sectionIndex, attempt } = parsed.data;

      const document = await DocumentCrudService.getDocument(
        userId,
        documentId,
      );
      const pad = document.scratchPads?.find(
        (candidate) => candidate.sectionIndex === sectionIndex,
      );
      if (!pad) {
        throw new HttpsError(
          'not-found',
          'No scratch pad found for this section.',
        );
      }

      const noteId = await saveScratchPadAttempt({
        userId,
        documentId,
        sectionIndex,
        heading: pad.heading,
        attempt,
      });
      if (!noteId) {
        throw new HttpsError('not-found', 'Document not found.');
      }

      return {
        success: true,
        data: { noteId } satisfies SaveScratchPadAnswerResponse,
      };
    } catch (error) {
      logger.error('Failed to retry saving scratch pad answer', {
        error: error instanceof Error ? error.message : String(error),
      });
      throwCallableError(error, 'Failed to save scratch pad answer');
    }
  },
);
