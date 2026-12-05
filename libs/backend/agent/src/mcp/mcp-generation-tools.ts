import { HttpsError } from 'firebase-functions/v2/https';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod/v4';
import {
  DocumentSourceType,
  getDocumentFallbackColor,
  type IDocumentAgentJobPayload,
} from '@shared-types';
import type { ExternalAuthResult } from '@study-forge/backend-core/lib/api-key-auth';
import {
  buildPendingDiagramQuiz,
  buildPendingFlashcardSet,
  buildPendingMatchQuiz,
  buildPendingQuiz,
  buildPendingSequenceQuiz,
  buildPendingSlideDeck,
} from '@study-forge/backend-artifacts/artifact-generation-records';
import {
  syncArtifactDirectoryIndex,
  syncDocumentDirectoryIndex,
} from '@study-forge/backend-directories/directory-item-index';
import { DocumentCrudService } from '@study-forge/backend-documents/document-crud';
import { validateContentForArtifactGeneration } from '@study-forge/backend-llm/llm';
import { LlmSetupRepository } from '@study-forge/backend-llm/llm/llm-setup-repository';
import {
  assertDirectoryExists,
  mcpId,
  runTool,
  writeTool,
} from './mcp-tool-result';
import {
  artifactSummary,
  documentSummary,
  getArtifactRecord,
} from './mcp-library-tools';
import { submitMcpGeneration } from '@study-forge/backend-generation/mcp-generation-submission';
import {
  prepareGenerationUpload,
  prepareUploadClaims,
  uploadPurposes,
} from '@study-forge/backend-generation/mcp-generation-uploads';

const requestId = z.string().trim().min(1).max(128);
const title = z.string().trim().min(1).max(200).optional();
const ruleIds = z.array(mcpId).max(100).optional();
const rules = {
  ruleIds,
  additionalRuleIds: ruleIds,
  ruleResolutionMode: z
    .enum(['inherit', 'inherit-plus-explicit', 'explicit-only'])
    .optional(),
};
const uploadId = z.string().regex(/^[A-Za-z0-9]{20}$/);
const uploadIds = (max: number) =>
  z
    .array(uploadId)
    .min(1)
    .max(max)
    .refine(
      (ids) => new Set(ids).size === ids.length,
      'Upload IDs must be unique.',
    );
const generationAnnotations = { ...writeTool, idempotentHint: true };
const artifacts = {
  generate_quiz: {
    creditKind: 'quiz',
    kind: 'quiz',
    recordKind: 'quiz',
    indexKind: 'quiz',
    label: 'Quiz',
    build: buildPendingQuiz,
  },
  generate_diagram_quiz: {
    creditKind: 'diagramQuiz',
    kind: 'artifactAgent',
    artifactKind: 'diagramQuiz',
    recordKind: 'diagramQuiz',
    indexKind: 'diagramQuiz',
    label: 'Diagram quiz',
    build: buildPendingDiagramQuiz,
  },
  generate_sequence_quiz: {
    creditKind: 'sequenceQuiz',
    kind: 'sequenceQuiz',
    recordKind: 'sequenceQuiz',
    indexKind: 'sequenceQuiz',
    label: 'Sequence quiz',
    build: buildPendingSequenceQuiz,
  },
  generate_match_quiz: {
    creditKind: 'matchQuiz',
    kind: 'matchQuiz',
    recordKind: 'matchQuiz',
    indexKind: 'matchQuiz',
    label: 'Match quiz',
    build: buildPendingMatchQuiz,
  },
  generate_flashcards: {
    creditKind: 'flashcards',
    kind: 'artifactAgent',
    artifactKind: 'flashcards',
    recordKind: 'flashcards',
    indexKind: 'flashcard',
    label: 'Flashcards',
    build: buildPendingFlashcardSet,
  },
  generate_slide_deck: {
    creditKind: 'slideDeck',
    kind: 'slideDeck',
    recordKind: 'slideDeck',
    indexKind: 'slideDeck',
    label: 'Slide deck',
    build: buildPendingSlideDeck,
  },
} as const;

const artifactInput = {
  requestId,
  documentIds: z.array(mcpId).min(1).max(5),
  directoryId: mcpId.optional(),
  title,
  additionalPrompt: z.string().trim().max(100000).optional(),
  ...rules,
};

const documentInput = {
  requestId,
  directoryId: mcpId,
  title,
  ...rules,
};

export function registerMcpGenerationTools(
  server: McpServer,
  auth: ExternalAuthResult,
) {
  const { userId } = auth;
  server.registerTool(
    'prepare_generation_upload',
    {
      description:
        'Prepare one file for generation. PUT the file bytes to uploadUrl using the returned headers, then pass uploadId to the generation tool.',
      inputSchema: {
        purpose: z.enum(uploadPurposes),
        filename: z.string().trim().min(1).max(255),
        contentType: z.string().trim().toLowerCase(),
        size: z.number().int().positive(),
      },
      annotations: writeTool,
    },
    (input) =>
      runTool('prepare_generation_upload', () =>
        prepareGenerationUpload(auth, input),
      ),
  );

  server.registerTool(
    'generate_document_from_prompt',
    {
      description:
        'Generate an AI Prompt document. Use get_document to check progress.',
      inputSchema: {
        ...documentInput,
        prompt: z.string().trim().min(10).max(250000),
        attachmentUploadIds: uploadIds(5).optional(),
        includeDiagrams: z.boolean().optional(),
        diagramCount: z.number().int().positive().optional(),
        includeScratchPads: z.boolean().optional(),
      },
      annotations: generationAnnotations,
    },
    ({ requestId, attachmentUploadIds, directoryId, ...input }) =>
      runTool('generate_document_from_prompt', async () => {
        const result = await submitMcpGeneration({
          ...auth,
          requestId,
          operation: 'generate_document_from_prompt',
          input: { ...input, directoryId, attachmentUploadIds },
          prepare: async () => {
            await assertDirectoryExists(userId, directoryId);
            const payload: IDocumentAgentJobPayload = {
              ...input,
              sourceKind: 'prompt',
            };
            const title = input.title ?? input.prompt.slice(0, 50);
            const routing = attachmentUploadIds
              ? await LlmSetupRepository.resolveUserRoutingContext(userId)
              : undefined;
            const workflow =
              routing?.setup.generationRoutes.documentFromPrompt?.workflow;
            const enforceContextLimit =
              workflow === 'direct' || workflow === 'directWithRepair';
            return {
              kind: 'documentFromPrompt',
              creditKind: 'documentFromPrompt',
              directoryId,
              payload: { ...payload, attachmentUploadIds },
              record: (id) =>
                DocumentCrudService.buildPendingDocument(userId, id, {
                  directoryId,
                  title,
                  sourceType: DocumentSourceType.GENERATED,
                  description: `Generated from prompt: ${input.prompt.slice(0, 100)}`,
                  tags: ['ai-generated', 'prompt-based'],
                }),
              syncIndex: (id) => syncDocumentDirectoryIndex(userId, id),
              prepareClaims:
                attachmentUploadIds &&
                ((tx, jobId) =>
                  prepareUploadClaims(
                    tx,
                    auth,
                    attachmentUploadIds,
                    'prompt-attachment',
                    jobId,
                    { enforceContextLimit },
                  )),
            };
          },
        });
        return {
          ...documentSummary(
            await DocumentCrudService.getDocument(userId, result.recordId),
          ),
          jobId: result.jobId,
        };
      }),
  );

  server.registerTool(
    'generate_document_from_screenshot',
    {
      description:
        'Generate a document from an uploaded screenshot. Use get_document to check progress.',
      inputSchema: {
        ...documentInput,
        screenshotUploadId: uploadId,
        prompt: z.string().trim().max(250000).optional(),
      },
      annotations: generationAnnotations,
    },
    ({ requestId, screenshotUploadId, directoryId, ...input }) =>
      runTool('generate_document_from_screenshot', async () => {
        const result = await submitMcpGeneration({
          ...auth,
          requestId,
          operation: 'generate_document_from_screenshot',
          input: { ...input, directoryId, screenshotUploadId },
          prepare: async () => {
            await assertDirectoryExists(userId, directoryId);
            const payload: IDocumentAgentJobPayload = {
              ...input,
              sourceKind: 'screenshot',
            };
            return {
              kind: 'documentFromScreenshot',
              creditKind: 'documentFromScreenshot',
              directoryId,
              payload: { ...payload, screenshotUploadId },
              record: (id) =>
                DocumentCrudService.buildPendingDocument(userId, id, {
                  directoryId,
                  title:
                    input.title ||
                    input.prompt?.slice(0, 50) ||
                    'Captured Document',
                  sourceType: DocumentSourceType.GENERATED,
                  description: 'Captured from screenshot',
                  tags: ['screenshot', 'captured'],
                }),
              syncIndex: (id) => syncDocumentDirectoryIndex(userId, id),
              prepareClaims: (tx, jobId) =>
                prepareUploadClaims(
                  tx,
                  auth,
                  [screenshotUploadId],
                  'screenshot',
                  jobId,
                ),
            };
          },
        });
        return {
          ...documentSummary(
            await DocumentCrudService.getDocument(userId, result.recordId),
          ),
          jobId: result.jobId,
        };
      }),
  );

  for (const name of Object.keys(artifacts)) {
    if (!isArtifactToolName(name)) continue;
    const config = artifacts[name];
    const generate = (
      input: z.output<z.ZodObject<typeof artifactInput>> & {
        imageUploadIds?: string[];
        descriptionRuleIds?: string[];
      },
    ) =>
      runTool(name, async () => {
        const { requestId, ...request } = input;
        const result = await submitMcpGeneration({
          ...auth,
          requestId,
          operation: name,
          input: request,
          prepare: async () => {
            const { documentIds, imageUploadIds } = request;
            const documents =
              await DocumentCrudService.loadDocumentsWithContentForGeneration(
                userId,
                documentIds,
                { requireCompleted: true },
              );
            const first = documents[0].doc;
            const directoryId = request.directoryId ?? first.directoryId;
            if (
              !directoryId ||
              documents.some(({ doc }) => doc.directoryId !== directoryId)
            ) {
              throw new HttpsError(
                'invalid-argument',
                'All source documents must belong to the selected directory.',
              );
            }
            await assertDirectoryExists(userId, directoryId);
            if (
              config.recordKind === 'quiz' ||
              config.recordKind === 'diagramQuiz' ||
              config.recordKind === 'sequenceQuiz' ||
              config.recordKind === 'matchQuiz'
            ) {
              const content = documents
                .map((document) => document.content)
                .join('\n\n---\n\n');
              try {
                validateContentForArtifactGeneration({
                  title: documents.map(({ doc }) => doc.title).join(' + '),
                  content,
                  wordCount: content.split(/\s+/).length,
                });
              } catch (error) {
                if (error instanceof Error)
                  throw new HttpsError('invalid-argument', error.message);
                throw error;
              }
            }
            const suffix =
              documentIds.length > 1 ? ` + ${documentIds.length - 1} more` : '';
            const title =
              request.title ?? `${config.label} for "${first.title}"${suffix}`;
            const artifactKind =
              'artifactKind' in config ? config.artifactKind : undefined;
            const ruleResolutionMode =
              request.ruleResolutionMode ??
              (request.ruleIds?.length || request.descriptionRuleIds?.length
                ? 'explicit-only'
                : 'inherit-plus-explicit');
            const payload = {
              ...request,
              directoryId,
              title,
              ruleResolutionMode,
              quizName: request.title,
              sequenceQuizName: request.title,
              ...(config.recordKind === 'matchQuiz'
                ? { matchQuizName: request.title }
                : {}),
              artifactKind,
              artifactPayload:
                artifactKind === 'flashcards'
                  ? { descriptionRuleIds: request.descriptionRuleIds }
                  : { diagramQuizName: request.title },
            };
            return {
              kind: config.kind,
              artifactKind,
              creditKind: imageUploadIds ? 'slideDeckText' : config.creditKind,
              dailySlideDeck: config.kind === 'slideDeck',
              directoryId,
              payload,
              record: (id) =>
                config.build(id, {
                  userId,
                  directoryId,
                  title,
                  documentId: first.id,
                  documentIds: documentIds.length > 1 ? documentIds : undefined,
                  documentTitle: first.title,
                  documentColor:
                    first.color ?? getDocumentFallbackColor(first.id),
                  documentColors:
                    documentIds.length > 1
                      ? documents.map(
                          ({ doc }) =>
                            doc.color ?? getDocumentFallbackColor(doc.id),
                        )
                      : undefined,
                }),
              syncIndex: (id) =>
                syncArtifactDirectoryIndex(userId, config.indexKind, id),
              prepareClaims:
                imageUploadIds &&
                ((tx, jobId) =>
                  prepareUploadClaims(
                    tx,
                    auth,
                    imageUploadIds,
                    'slide-image',
                    jobId,
                  )),
            };
          },
        });
        const artifact = await getArtifactRecord(
          userId,
          config.recordKind,
          result.recordId,
        );
        return {
          ...artifactSummary(config.recordKind, artifact),
          jobId: result.jobId,
        };
      });

    const description = `Generate a ${config.label.toLowerCase()} from one to five source documents. Use get_artifact to check progress.`;
    if (name === 'generate_slide_deck') {
      server.registerTool(
        name,
        {
          description: `${description} Pass imageUploadIds in slide order to use your own images.`,
          inputSchema: {
            ...artifactInput,
            imageUploadIds: uploadIds(64).optional(),
          },
          annotations: generationAnnotations,
        },
        generate,
      );
    } else if (name === 'generate_flashcards') {
      server.registerTool(
        name,
        {
          description,
          inputSchema: { ...artifactInput, descriptionRuleIds: ruleIds },
          annotations: generationAnnotations,
        },
        generate,
      );
    } else {
      server.registerTool(
        name,
        {
          description,
          inputSchema: artifactInput,
          annotations: generationAnnotations,
        },
        generate,
      );
    }
  }
}

function isArtifactToolName(name: string): name is keyof typeof artifacts {
  return Object.hasOwn(artifacts, name);
}
