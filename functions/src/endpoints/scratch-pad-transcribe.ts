import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { defineSecret } from 'firebase-functions/params';
import { logger } from 'firebase-functions/v2';
import { langsmithApiKey } from '../langsmith-secret';
import { validateVerifiedAuth } from '@study-forge/backend-core/lib/auth';
import { withUsageReservation } from '@study-forge/backend-generation/generation-limits';
import {
  DocumentCrudService,
  DocumentNotFoundError,
} from '@study-forge/backend-documents/document-crud';
import {
  TranscriptionError,
  transcribeSpokenAnswer,
} from '@study-forge/backend-llm/llm/gemini-transcription-client';
import { GeminiCallError } from '@study-forge/backend-llm/llm/tracked-gemini-generate';
import {
  SCRATCH_PAD_QUESTION_CHANGED_CODE,
  SPOKEN_ANSWER_MAX_BYTES,
  SPOKEN_ANSWER_TOO_LONG_CODE,
  transcribeScratchPadAnswerRequestSchema,
  type TranscribeScratchPadAnswerResponse,
} from '@shared-types';

const geminiApiKey = defineSecret('GEMINI_API_KEY');
const llmSettingsEncryptionKey = defineSecret('LLM_SETTINGS_ENCRYPTION_KEY');

function recordingTooLong(): HttpsError {
  return new HttpsError(
    'invalid-argument',
    'This recording is over 2 minutes. Try a shorter answer.',
    { code: SPOKEN_ANSWER_TOO_LONG_CODE },
  );
}

/**
 * Writes down a spoken scratch pad answer for the learner to edit and check.
 * Nothing is graded or saved, and the recording is never stored or logged
 * (ADR 026). Costs no credits, but only on plans that include it.
 */
export const transcribeScratchPadAnswer = onCall(
  {
    region: 'asia-east1',
    cors: true,
    secrets: [geminiApiKey, llmSettingsEncryptionKey, langsmithApiKey],
    timeoutSeconds: 60,
    memory: '512MiB',
    // Each request holds several copies of a recording in memory.
    concurrency: 10,
  },
  async (request) => {
    const startedAt = Date.now();
    // Filled in as they become known. Never holds audio or words.
    const logFields: Record<string, string | number> = {};
    try {
      const userId = await validateVerifiedAuth(request);
      const parsed = transcribeScratchPadAnswerRequestSchema.safeParse(
        request.data,
      );
      if (!parsed.success) {
        throw new HttpsError('invalid-argument', 'Invalid spoken answer.');
      }
      const { documentId, sectionIndex, question, mimeType, audioBase64 } =
        parsed.data;
      const audioBytes = Buffer.byteLength(audioBase64, 'base64');
      Object.assign(logFields, {
        userId,
        documentId,
        sectionIndex,
        mimeType,
        audioBytes,
      });
      if (audioBytes > SPOKEN_ANSWER_MAX_BYTES) {
        throw recordingTooLong();
      }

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
      if (question !== pad.question) {
        throw new HttpsError(
          'failed-precondition',
          'This question was replaced while you were answering. Reload the document to see the new one.',
          { code: SCRATCH_PAD_QUESTION_CHANGED_CODE },
        );
      }

      const text = await withUsageReservation(
        userId,
        'scratchPadTranscription',
        undefined,
        () =>
          transcribeSpokenAnswer({
            userId,
            audioBase64,
            mimeType,
          }),
      );

      logger.info('Spoken scratch pad answer written down', {
        ...logFields,
        textLength: text.length,
        durationMs: Date.now() - startedAt,
      });
      return {
        success: true,
        data: { text } satisfies TranscribeScratchPadAnswerResponse,
      };
    } catch (error) {
      if (error instanceof HttpsError) throw error;
      if (error instanceof DocumentNotFoundError) {
        throw new HttpsError('not-found', 'Document not found.');
      }
      if (error instanceof TranscriptionError && error.reason === 'too-long') {
        throw recordingTooLong();
      }
      // Other messages can quote a reply, so only safe fields are logged.
      logger.error('Failed to write down spoken scratch pad answer', {
        ...logFields,
        durationMs: Date.now() - startedAt,
        errorType: error instanceof Error ? error.name : typeof error,
        ...(error instanceof TranscriptionError
          ? { reason: error.reason, detail: error.detail ?? null }
          : {}),
        ...(error instanceof GeminiCallError
          ? { providerStatus: error.status ?? null }
          : {}),
      });
      throw new HttpsError(
        'unavailable',
        'Couldn’t write down your answer. Try again.',
      );
    }
  },
);
