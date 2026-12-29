import { defineSecret, projectID } from 'firebase-functions/params';
import { logger } from 'firebase-functions/v2';
import { HttpsError, onCall, onRequest } from 'firebase-functions/v2/https';
import { z } from 'zod';
import { startDocumentVoiceSessionRequestSchema } from '@shared-types';
import { validateVerifiedAuth } from '@study-forge/backend-core/lib/auth';
import { FUNCTIONS_REGION } from '@study-forge/backend-core/lib/firebase-global-options';
import { startDocumentVoiceSession } from '@study-forge/backend-documents/document-voice-service';
import { saveVoiceStudyReport, VOICE_STUDY_WEBHOOK_HEADER } from '@study-forge/backend-documents/voice-study-notes';

const vapiPrivateApiKey = defineSecret('VAPI_PRIVATE_API_KEY');
const vapiOrgId = defineSecret('VAPI_ORG_ID');

function getWebhookUrl(): string | undefined {
  const configuredUrl = process.env.VAPI_VOICE_STUDY_WEBHOOK_URL?.trim();
  if (configuredUrl) {
    if (!URL.canParse(configuredUrl)) return undefined;
    const url = new URL(configuredUrl);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined;
  }
  if (process.env.FUNCTIONS_EMULATOR === 'true') return undefined;
  const projectId = process.env.GCLOUD_PROJECT || (process.env.FIREBASE_CONFIG && projectID.value());
  if (projectId) return `https://${FUNCTIONS_REGION}-${projectId}.cloudfunctions.net/documentVoiceReport`;
}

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
    const webhookUrl = getWebhookUrl();
    if (!apiKey || !orgId.success || !webhookUrl) {
      logger.warn('Voice Study configuration is incomplete', {
        hasVapiCredentials: Boolean(apiKey) && orgId.success,
        hasWebhookUrl: Boolean(webhookUrl),
      });
      throw new HttpsError(
        'unavailable',
        'Voice Study is currently unavailable.',
      );
    }

    try {
      return await startDocumentVoiceSession(userId, parsed.data.documentId, {
        apiKey,
        orgId: orgId.data,
        webhookUrl,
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

export const documentVoiceReport = onRequest(
  { invoker: 'public', cors: false, timeoutSeconds: 20 },
  async (request, response) => {
    if (request.method !== 'POST') {
      response.set('Allow', 'POST').sendStatus(405);
      return;
    }

    try {
      const result = await saveVoiceStudyReport(request.get(VOICE_STUDY_WEBHOOK_HEADER), request.body);
      if (result.status === 204) logger.info('Voice Study report processed', { outcome: result.outcome });
      response.status(result.status).end();
    } catch (error) {
      logger.error('Voice Study report processing failed', {
        errorType: error instanceof Error ? error.name : typeof error,
      });
      response.status(503).end();
    }
  },
);
