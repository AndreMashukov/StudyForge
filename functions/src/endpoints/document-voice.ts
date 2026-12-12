import { defineSecret } from 'firebase-functions/params';
import { logger } from 'firebase-functions/v2';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { z } from 'zod';
import { startDocumentVoiceSessionRequestSchema } from '@shared-types';
import { validateVerifiedAuth } from '@study-forge/backend-core/lib/auth';
import { startDocumentVoiceSession } from '@study-forge/backend-documents/document-voice-service';

const vapiPrivateApiKey = defineSecret('VAPI_PRIVATE_API_KEY');
const vapiOrgId = defineSecret('VAPI_ORG_ID');

export const startDocumentVoice = onCall(
  { secrets: [vapiPrivateApiKey, vapiOrgId], timeoutSeconds: 30 },
  async (request) => {
    const userId = await validateVerifiedAuth(request);
    const parsed = startDocumentVoiceSessionRequestSchema.safeParse(
      request.data,
    );
    if (!parsed.success) {
      throw new HttpsError(
        'invalid-argument',
        'A valid document ID is required.',
      );
    }

    const apiKey = vapiPrivateApiKey.value()?.trim();
    const orgId = z.uuid().safeParse(vapiOrgId.value()?.trim());
    if (!apiKey || !orgId.success) {
      throw new HttpsError(
        'unavailable',
        'Voice Study is currently unavailable.',
      );
    }

    try {
      return await startDocumentVoiceSession(userId, parsed.data.documentId, {
        apiKey,
        orgId: orgId.data,
      });
    } catch (error) {
      if (error instanceof HttpsError) throw error;
      logger.error('Voice Study could not start', {
        documentId: parsed.data.documentId,
        errorType: error instanceof Error ? error.name : typeof error,
      });
      throw new HttpsError(
        'unavailable',
        'Couldn’t start Voice Study. Try again.',
      );
    }
  },
);
