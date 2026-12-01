import { getDocumentFallbackColor } from '@shared-types';
import {
  createPendingDiagramQuiz,
  createPendingMatchQuiz,
  createPendingSequenceQuiz,
  createPendingSlideDeck,
  failPendingDiagramQuiz,
  failPendingMatchQuiz,
  failPendingSequenceQuiz,
  failPendingSlideDeck,
} from '@study-forge/backend-artifacts/artifact-generation-records';
import { directoryService } from '@study-forge/backend-directories/directory';
import { DocumentCrudService } from '@study-forge/backend-documents/document-crud';
import { enqueueGenerationJob } from '@study-forge/backend-generation/generation-enqueue';
import {
  enforceCallableGenerationLimits,
  enforceCallableSlideDeckGenerationLimits,
  refundSlideDeckGenerationReservationsSafe,
  refundUsageReservationSafe,
} from '@study-forge/backend-generation/generation-limits';
import { validateContentForArtifactGeneration } from '@study-forge/backend-llm/llm/content-validation';
import {
  AGENT_GENERATION_LIMITS,
  assertGenerationBatchAllowed,
} from '../runner/agent-generation-plan';
import { throwIfAgentRequestAborted } from '../runner/agent-request-abort';
import type {
  AgentToolDefinition,
  AgentToolRuntimeContext,
} from './create-agent-tools';
import { parseStringArray } from './rule-tool-args';

const workspaceArtifacts = {
  generate_diagram_quiz: {
    itemType: 'diagramQuiz',
    count: 'diagramQuizzes',
    label: 'Diagram quiz',
    createPending: createPendingDiagramQuiz,
    failPending: failPendingDiagramQuiz,
  },
  generate_sequence_quiz: {
    itemType: 'sequenceQuiz',
    count: 'sequenceQuizzes',
    label: 'Sequence quiz',
    createPending: createPendingSequenceQuiz,
    failPending: failPendingSequenceQuiz,
  },
  generate_match_quiz: {
    itemType: 'matchQuiz',
    count: 'matchQuizzes',
    label: 'Match quiz',
    createPending: createPendingMatchQuiz,
    failPending: failPendingMatchQuiz,
  },
  generate_slide_deck: {
    itemType: 'slideDeck',
    count: 'slideDecks',
    label: 'Slide deck',
    createPending: createPendingSlideDeck,
    failPending: failPendingSlideDeck,
  },
} as const;

type WorkspaceArtifactToolName = keyof typeof workspaceArtifacts;

export function isWorkspaceArtifactTool(
  name: string,
): name is WorkspaceArtifactToolName {
  return Object.hasOwn(workspaceArtifacts, name);
}

export function workspaceArtifactCount(name: WorkspaceArtifactToolName) {
  return workspaceArtifacts[name].count;
}

interface IQueuedWorkspaceArtifact {
  id: string;
  jobId: string;
  title: string;
  directoryId: string;
  itemType: (typeof workspaceArtifacts)[WorkspaceArtifactToolName]['itemType'];
  generationStatus: 'pending';
}

function artifactJobFields(
  itemType: IQueuedWorkspaceArtifact['itemType'],
  recordId: string,
  title: string,
) {
  switch (itemType) {
    case 'diagramQuiz':
      return {
        kind: 'artifactAgent',
        artifactKind: itemType,
        payload: {
          artifactKind: itemType,
          recordId,
          artifactPayload: { diagramQuizName: title },
        },
      } as const;
    case 'sequenceQuiz':
      return { kind: itemType, payload: { sequenceQuizName: title } };
    case 'matchQuiz':
      return { kind: itemType, payload: { matchQuizName: title } };
    case 'slideDeck':
      return { kind: itemType, payload: {} };
  }
}

export function createWorkspaceArtifactTools(
  context: AgentToolRuntimeContext,
  onQueued: (
    name: WorkspaceArtifactToolName,
    artifact: IQueuedWorkspaceArtifact,
  ) => void,
): AgentToolDefinition[] {
  const { userId, abortSignal } = context;
  return Object.keys(workspaceArtifacts)
    .filter(isWorkspaceArtifactTool)
    .map((name) => {
      const config = workspaceArtifacts[name];
      const { itemType, count, label } = config;
      return {
        name,
        description: `Generate a ${label.toLowerCase()} from completed documents in one directory. Returns a pending artifact, and generation continues in the background.`,
        parameters: {
          type: 'object',
          properties: {
            documentIds: {
              type: 'array',
              items: { type: 'string' },
              minItems: 1,
              maxItems: AGENT_GENERATION_LIMITS.maxSourceDocuments,
            },
            title: { type: 'string', maxLength: 200 },
            additionalPrompt: { type: 'string', maxLength: 100000 },
          },
          required: ['documentIds'],
        },
        execute: async (args) => {
          const documentIds = parseStringArray(
            args.documentIds,
            'documentIds',
          ).map((id) => id.trim());
          if (
            documentIds.length < 1 ||
            documentIds.length > AGENT_GENERATION_LIMITS.maxSourceDocuments
          ) {
            throw new Error(
              `Choose one to ${AGENT_GENERATION_LIMITS.maxSourceDocuments} source documents.`,
            );
          }
          if (
            documentIds.some((id) => !/^(?!\.{1,2}$)[^/]{1,1500}$/u.test(id)) ||
            new Set(documentIds).size !== documentIds.length
          ) {
            throw new Error('Source document IDs must be valid and unique.');
          }
          assertGenerationBatchAllowed(context.generationBatchCounts, {
            [count]: 1,
          });
          throwIfAgentRequestAborted(abortSignal);

          const sources =
            await DocumentCrudService.loadDocumentsWithContentForGeneration(
              userId,
              documentIds,
              { requireCompleted: true },
            );
          const first = sources[0].doc;
          const directoryId = first.directoryId;
          if (
            !directoryId ||
            sources.some(({ doc }) => doc.directoryId !== directoryId)
          ) {
            throw new Error(
              'All source documents must belong to the same directory.',
            );
          }
          await directoryService.validateDirectoryId(userId, directoryId);
          if (sources.some(({ content }) => !content.trim())) {
            throw new Error('Every source document must have content.');
          }
          if (itemType !== 'slideDeck') {
            const content = sources
              .map((source) => source.content)
              .join('\n\n---\n\n');
            validateContentForArtifactGeneration({
              title: sources.map(({ doc }) => doc.title).join(' + '),
              content,
              wordCount: content.split(/\s+/).length,
            });
          }

          const suffix =
            documentIds.length > 1 ? ` + ${documentIds.length - 1} more` : '';
          const title =
            readOptionalText(args.title, 'title', 200) ??
            `${label} for "${first.title}"${suffix}`;
          const additionalPrompt = readOptionalText(
            args.additionalPrompt,
            'additionalPrompt',
            100000,
          );
          throwIfAgentRequestAborted(abortSignal);
          const reservations =
            itemType === 'slideDeck'
              ? await enforceCallableSlideDeckGenerationLimits(userId)
              : {
                  usageReservation: await enforceCallableGenerationLimits(
                    userId,
                    itemType,
                  ),
                };
          const usageReservationId = reservations.usageReservation.id;
          const dailySlideDeckReservationId =
            'dailySlideDeckReservation' in reservations
              ? reservations.dailySlideDeckReservation.id
              : undefined;

          let recordId: string | undefined;
          let jobId: string;
          try {
            throwIfAgentRequestAborted(abortSignal);
            recordId = await config.createPending({
              userId,
              directoryId,
              title,
              documentId: first.id,
              documentIds: documentIds.length > 1 ? documentIds : undefined,
              documentTitle: first.title,
              documentColor: first.color ?? getDocumentFallbackColor(first.id),
              documentColors:
                documentIds.length > 1
                  ? sources.map(
                      ({ doc }) =>
                        doc.color ?? getDocumentFallbackColor(doc.id),
                    )
                  : undefined,
            });
            throwIfAgentRequestAborted(abortSignal);
            const { payload, ...jobFields } = artifactJobFields(
              itemType,
              recordId,
              title,
            );
            jobId = await enqueueGenerationJob({
              userId,
              directoryId,
              recordId,
              ...jobFields,
              usageReservationId,
              dailySlideDeckReservationId,
              payload: {
                ...payload,
                documentIds,
                directoryId,
                title,
                additionalPrompt,
                ruleResolutionMode: 'inherit-plus-explicit',
              },
            });
          } catch (error) {
            if (recordId) {
              const message =
                error instanceof Error ? error.message : String(error);
              await config
                .failPending(userId, recordId, message)
                .catch(() => undefined);
            }
            if (itemType === 'slideDeck') {
              await refundSlideDeckGenerationReservationsSafe({
                userId,
                usageReservationId,
                dailySlideDeckReservationId,
              });
            } else {
              await refundUsageReservationSafe(userId, usageReservationId);
            }
            throw error;
          }

          context.generationBatchCounts[count] += 1;
          const artifact: IQueuedWorkspaceArtifact = {
            id: recordId,
            jobId,
            title,
            directoryId,
            itemType,
            generationStatus: 'pending',
          };
          onQueued(name, artifact);
          return { ...artifact, artifactId: artifact.id };
        },
      };
    });
}

function readOptionalText(
  value: unknown,
  name: string,
  limit: number,
): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.trim().length > limit) {
    throw new Error(`Invalid ${name}. Use up to ${limit} characters.`);
  }
  return value.trim() || undefined;
}
