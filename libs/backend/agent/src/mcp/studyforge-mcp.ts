import { HttpsError } from 'firebase-functions/v2/https';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
export { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod/v4';
import { DocumentSourceType, DocumentStatus } from '@shared-types';
import type { ExternalAuthResult } from '@study-forge/backend-core/lib/api-key-auth';
import { directoryService } from '@study-forge/backend-directories/directory';
import { DocumentCrudService } from '@study-forge/backend-documents/document-crud';
import { DocumentService } from '@study-forge/backend-documents/document-storage';
import {
  assertDirectoryExists,
  mcpId as documentId,
  readOnly,
  runTool,
} from './mcp-tool-result';
import { documentSummary, registerMcpLibraryTools } from './mcp-library-tools';
import { registerMcpGenerationTools } from './mcp-generation-tools';
import { registerMcpKnowledgeTools } from './mcp-knowledge-tools';
import { submitExternalDocument } from '@study-forge/backend-generation/external-document-submission';

const MAX_NOTES_LENGTH = 250_000;
const MAX_DOCUMENT_RESULT_LENGTH = 20_000;
export function createMcpServer(auth: ExternalAuthResult): McpServer {
  const { userId, limiterKey } = auth;
  const server = new McpServer({ name: 'studyforge', version: '1.0.0' });

  server.registerTool(
    'list_directories',
    {
      description:
        'Find directories in your StudyForge library. Omit parentId for top-level directories.',
      inputSchema: {
        parentId: documentId.optional(),
        tree: z.boolean().optional(),
      },
      annotations: readOnly,
    },
    ({ parentId, tree }) =>
      runTool('list_directories', async () => {
        if (tree) {
          if (parentId)
            throw new HttpsError(
              'invalid-argument',
              'Omit parentId when requesting the full directory tree.',
            );
          return { ...(await directoryService.getDirectoryTree(userId)) };
        }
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
        sourceType: z.enum(DocumentSourceType).optional(),
        status: z.enum(DocumentStatus).optional(),
        sortBy: z.enum(['createdAt', 'updatedAt', 'title']).optional(),
        sortOrder: z.enum(['asc', 'desc']).optional(),
      },
      annotations: readOnly,
    },
    (input) =>
      runTool('list_documents', async () => {
        await assertDirectoryExists(userId, input.directoryId);
        const page = await DocumentCrudService.listDocuments(userId, input);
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
      runTool('get_document', async () => {
        const doc = await DocumentCrudService.getDocument(
          userId,
          input.documentId,
        );
        return {
          ...documentSummary(doc),
          wordCount: doc.wordCount,
          sourceUrl: doc.sourceUrl,
          contentFormat: doc.contentFormat,
          appliedRuleIds: doc.appliedRuleIds,
          createdAt: doc.createdAt,
          updatedAt: doc.updatedAt,
        };
      }),
  );

  server.registerTool(
    'get_document_content',
    {
      description:
        'Read up to 20,000 characters of a completed StudyForge document. Pass nextOffset to continue.',
      inputSchema: { documentId, offset: z.number().int().min(0).default(0) },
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
            storagePath: document.storagePath || undefined,
            contentFormat: document.contentFormat,
          },
        );
        const end = input.offset + MAX_DOCUMENT_RESULT_LENGTH;
        return {
          ...summary,
          content: stored.content.slice(input.offset, end),
          contentFormat: stored.contentFormat,
          truncated: stored.content.length > end,
          nextOffset: stored.content.length > end ? end : null,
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
        sourceType: z
          .enum(DocumentSourceType)
          .default(DocumentSourceType.GENERATED),
        description: z.string().max(10000).optional(),
        tags: z.array(z.string().trim().min(1).max(100)).max(100).optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    ({ requestId, ...input }) =>
      runTool('save_document', async () => {
        const saved = await submitExternalDocument(
          userId,
          limiterKey,
          input,
          requestId,
        );
        return documentSummary(
          await DocumentCrudService.getDocument(userId, saved.documentId),
        );
      }),
  );

  registerMcpLibraryTools(server, userId);
  registerMcpGenerationTools(server, auth);
  registerMcpKnowledgeTools(server, auth);
  return server;
}
