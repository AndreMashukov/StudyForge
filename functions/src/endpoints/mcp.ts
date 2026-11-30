import { logger } from 'firebase-functions/v2';
import { onRequest } from 'firebase-functions/v2/https';
import {
  validateBearerApiKey,
  type ExternalAuthResult,
} from '@study-forge/backend-core/lib/api-key-auth';
import {
  createMcpServer,
  StreamableHTTPServerTransport,
} from '@study-forge/backend-generation/studyforge-mcp';

export const mcp = onRequest(
  { cors: false, invoker: 'public', region: 'asia-east1', maxInstances: 5 },
  async (req, res) => {
    res.set('Cache-Control', 'no-store');
    // Claude Code connects directly and sends no browser Origin header.
    if (req.headers.origin !== undefined) {
      res.status(403).send('Unsupported origin.');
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
