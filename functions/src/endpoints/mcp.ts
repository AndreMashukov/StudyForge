import { logger } from 'firebase-functions/v2';
import { defineSecret } from 'firebase-functions/params';
import { receiveGenerationUpload } from '@study-forge/backend-generation/mcp-generation-uploads';
import { HttpsError, onRequest } from 'firebase-functions/v2/https';
import {
  validateBearerApiKey,
  type ExternalAuthResult,
} from '@study-forge/backend-core/lib/api-key-auth';
import {
  createMcpServer,
  StreamableHTTPServerTransport,
} from '@study-forge/backend-agent/mcp/studyforge-mcp';

const geminiApiKey = defineSecret('GEMINI_API_KEY');
const llmSettingsEncryptionKey = defineSecret('LLM_SETTINGS_ENCRYPTION_KEY');

export const mcp = onRequest(
  {
    cors: false,
    invoker: 'public',
    region: 'asia-east1',
    maxInstances: 5,
    secrets: [geminiApiKey, llmSettingsEncryptionKey],
  },
  async (req, res) => {
    res.set('Cache-Control', 'no-store');
    // Claude Code connects directly and sends no browser Origin header.
    if (req.headers.origin !== undefined) {
      res.status(403).send('Unsupported origin.');
      return;
    }

    const uploadId = /^\/uploads\/([A-Za-z0-9]{20})$/.exec(req.path)?.[1];
    if (uploadId) {
      if (req.method !== 'PUT') {
        res.set('Allow', 'PUT').status(405).send('Method not allowed.');
        return;
      }
      try {
        await receiveGenerationUpload(
          uploadId,
          req.get('Authorization'),
          req.get('Content-Type'),
          req.rawBody,
        );
        res.status(204).end();
      } catch (error) {
        if (error instanceof HttpsError) {
          const status =
            error.code === 'permission-denied'
              ? 403
              : error.code === 'already-exists'
                ? 409
                : 400;
          res.status(status).json({ error: error.message });
        } else {
          logger.error('StudyForge MCP upload failed');
          res.status(500).json({ error: 'The file could not be uploaded.' });
        }
      }
      return;
    }

    let auth: ExternalAuthResult;
    try {
      auth = await validateBearerApiKey(req.get('Authorization'));
    } catch {
      res.set('WWW-Authenticate', 'Bearer realm="StudyForge"');
      res.status(401).send('A valid StudyForge API key is required.');
      return;
    }

    const server = createMcpServer(auth);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.once('close', () => {
      void server
        .close()
        .catch(() => logger.warn('Could not close StudyForge MCP transport'));
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  },
);
