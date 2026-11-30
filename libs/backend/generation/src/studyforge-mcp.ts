import { logger } from 'firebase-functions/v2';
import { HttpsError } from 'firebase-functions/v2/https';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
export { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod/v4';
import { DocumentSourceType, type DocumentEnhanced } from '@shared-types';
import type { ExternalAuthResult } from '@study-forge/backend-core/lib/api-key-auth';
import { CursorPaginationError } from '@study-forge/backend-core/lib/cursor-pagination';
import { RateLimitError } from '@study-forge/backend-core/services/api-rate-limit';
import { UsageLimitError } from '@study-forge/backend-core/services/usage-limit-error';
import { directoryService } from '@study-forge/backend-directories/directory';
import {
  DocumentCrudService,
  DocumentNotFoundError,
} from '@study-forge/backend-documents/document-crud';
import { DocumentService } from '@study-forge/backend-documents/document-storage';
import { submitExternalDocument } from './external-document-submission';

const MAX_NOTES_LENGTH = 250_000;
const MAX_DOCUMENT_RESULT_LENGTH = 20_000;
const documentId = z
  .string()
  .min(1)
  .max(1500)
  .regex(/^(?!\.{1,2}$)[^/]+$/u);
const readOnly = { readOnlyHint: true, openWorldHint: false };

function documentSummary(document: DocumentEnhanced) {
  const projectId =
    process.env.GCLOUD_PROJECT ?? process.env.GOOGLE_CLOUD_PROJECT;
  const appOrigin =
    process.env.FUNCTIONS_EMULATOR === 'true'
      ? 'http://localhost:4200'
      : `https://${projectId}.web.app`;
  return {
    documentId: document.id,
    title: document.title,
    directoryId: document.directoryId,
    generationStatus: document.generationStatus ?? 'completed',
    url: `${appOrigin}/document/${encodeURIComponent(document.id)}`,
  };
}

function result(
  data: Record<string, unknown>,
  isError = false,
): CallToolResult {
  return {
    structuredContent: data,
    content: [{ type: 'text', text: JSON.stringify(data) }],
    ...(isError ? { isError: true } : {}),
  };
}

async function runTool(
  tool: string,
  run: () => Promise<Record<string, unknown>>,
): Promise<CallToolResult> {
  try {
    return result(await run());
  } catch (error) {
    if (error instanceof RateLimitError) {
      return result(
        {
          code: 'RATE_LIMITED',
          message: error.message,
          retryAfterSeconds: error.retryAfterSeconds,
        },
        true,
      );
    }
    if (error instanceof UsageLimitError) {
      return result(
        { code: error.code, message: error.message, details: error.details },
        true,
      );
    }
    if (error instanceof DocumentNotFoundError) {
      return result(
        { code: 'not-found', message: 'Document not found.' },
        true,
      );
    }
    if (error instanceof CursorPaginationError) {
      return result({ code: 'invalid-argument', message: error.message }, true);
    }
    if (error instanceof HttpsError) {
      return result({ code: error.code, message: error.message }, true);
    }
    logger.error('StudyForge MCP tool failed', { tool });
    return result(
      {
        code: 'internal',
        message:
          'StudyForge could not complete the request. Retry with the same inputs.',
      },
      true,
    );
  }
}

async function assertDirectoryExists(
  userId: string,
  directoryId: string | undefined,
): Promise<void> {
  if (
    directoryId &&
    !(await directoryService.getDirectory(userId, directoryId))
  ) {
    throw new HttpsError('not-found', 'Directory not found.');
  }
}

export function createMcpServer({
  userId,
  limiterKey,
}: ExternalAuthResult): McpServer {
  const server = new McpServer({ name: 'studyforge', version: '1.0.0' });

  server.registerTool(
    'list_directories',
    {
      description:
        'Find directories in your StudyForge library. Omit parentId for top-level directories.',
      inputSchema: { parentId: documentId.optional() },
      annotations: readOnly,
    },
    ({ parentId }) =>
      runTool('list_directories', async () => {
        await assertDirectoryExists(userId, parentId);
        const directories = await directoryService.listChildDirectories(
          userId,
          parentId ?? null,
        );
        return {
          directories: directories.map(({ id, name }) => ({
            directoryId: id,
            name,
          })),
        };
      }),
  );

  server.registerTool(
    'list_documents',
    {
      description:
        'List StudyForge document summaries across the library or within one directory. Pass nextCursor from the previous result to continue.',
      inputSchema: {
        directoryId: documentId.optional(),
        cursor: z.string().min(1).max(8192).optional(),
        limit: z.number().int().min(1).max(100).default(20),
      },
      annotations: readOnly,
    },
    ({ directoryId, cursor, limit }) =>
      runTool('list_documents', async () => {
        await assertDirectoryExists(userId, directoryId);
        const page = await DocumentCrudService.listDocuments(userId, {
          directoryId,
          cursor,
          limit,
        });
        return {
          documents: page.documents.map(documentSummary),
          total: page.total,
          hasMore: page.hasMore,
          nextCursor: page.nextCursor ?? null,
        };
      }),
  );

  server.registerTool(
    'get_document',
    {
      description:
        'Get metadata, a StudyForge link, and the generation status of a document. Use this to check a document after save_document.',
      inputSchema: { documentId },
      annotations: readOnly,
    },
    (input) =>
      runTool('get_document', async () =>
        documentSummary(
          await DocumentCrudService.getDocument(userId, input.documentId),
        ),
      ),
  );

  server.registerTool(
    'get_document_content',
    {
      description:
        'Read the study material from a completed StudyForge document. The result reports whether the body was truncated.',
      inputSchema: { documentId },
      annotations: readOnly,
    },
    (input) =>
      runTool('get_document_content', async () => {
        const document = await DocumentCrudService.getDocument(
          userId,
          input.documentId,
        );
        const summary = documentSummary(document);
        if (summary.generationStatus !== 'completed') {
          return { ...summary, content: null };
        }
        const stored = await DocumentService.getDocumentContentWithFormat(
          userId,
          document.id,
          {
            contentFormat: document.contentFormat,
          },
        );
        return {
          ...summary,
          content: stored.content.slice(0, MAX_DOCUMENT_RESULT_LENGTH),
          contentFormat: stored.contentFormat,
          truncated: stored.content.length > MAX_DOCUMENT_RESULT_LENGTH,
        };
      }),
  );

  server.registerTool(
    'save_document',
    {
      description:
        'Send Markdown or text notes to StudyForge to generate a learning document in the selected directory. This uses StudyForge generation credits. Create a unique requestId for each intended save and reuse it with identical inputs when retrying. Use get_document to check the result.',
      inputSchema: {
        title: z.string().trim().min(1).max(200),
        content: z
          .string()
          .max(MAX_NOTES_LENGTH)
          .refine((content) => content.trim().length > 0),
        directoryId: documentId,
        requestId: z.string().trim().min(1).max(128),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    ({ title, content, directoryId, requestId }) =>
      runTool('save_document', async () => {
        const saved = await submitExternalDocument(
          userId,
          limiterKey,
          {
            title,
            content,
            directoryId,
            sourceType: DocumentSourceType.GENERATED,
          },
          requestId,
        );
        return documentSummary(
          await DocumentCrudService.getDocument(userId, saved.documentId),
        );
      }),
  );

  return server;
}
