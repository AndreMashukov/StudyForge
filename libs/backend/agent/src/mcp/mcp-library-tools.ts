import { HttpsError } from 'firebase-functions/v2/https';
import { getStorage } from 'firebase-admin/storage';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod/v4';
import {
  RuleApplicability,
  RuleColor,
  type DocumentEnhanced,
} from '@shared-types';
import { FirestorePaths } from '@study-forge/backend-core/lib/firestore-paths';
import {
  applyOrderedQueryWithCursor,
  encodeCursor,
} from '@study-forge/backend-core/lib/cursor-pagination';
import { directoryService } from '@study-forge/backend-directories/directory';
import { resolveRulesForDirectory } from '@study-forge/backend-directories/rule-resolution';
import {
  attachRuleToDirectory,
  createRule,
  detachRuleFromDirectory,
  getRule,
  getRules,
  updateRule,
} from '@study-forge/backend-directories/rule-crud';
import {
  createRuleFromBlueprint,
  searchRuleBlueprints,
} from '@study-forge/backend-directories/rule-blueprints';
import {
  assertDirectoryExists,
  mcpId,
  readOnly,
  runTool,
  studyForgeUrl,
  writeTool,
} from './mcp-tool-result';

const artifactCollection = {
  quiz: FirestorePaths.quizzes,
  diagramQuiz: FirestorePaths.diagramQuizzes,
  sequenceQuiz: FirestorePaths.sequenceQuizzes,
  flashcards: FirestorePaths.flashcardSets,
  slideDeck: FirestorePaths.slideDecks,
  matchQuiz: FirestorePaths.matchQuizzes,
};
const readableArtifactKinds = [
  'quiz',
  'diagramQuiz',
  'sequenceQuiz',
  'flashcards',
  'slideDeck',
  'matchQuiz',
] as const;
type McpArtifactKind = keyof typeof artifactCollection;
const artifactRoutes = {
  quiz: 'quiz',
  diagramQuiz: 'diagram-quiz',
  sequenceQuiz: 'sequence-quiz',
  flashcards: 'flashcards',
  slideDeck: 'slides',
  matchQuiz: 'match-quiz',
};
const artifactBodyFields = {
  quiz: 'questions',
  diagramQuiz: 'questions',
  sequenceQuiz: 'questions',
  matchQuiz: 'questions',
  flashcards: 'flashcards',
  slideDeck: 'slides',
};

const cursor = z.string().min(1).max(8192).optional();
const limit = z.number().int().min(1).max(100).default(20);
const name = z.string().trim().min(1).max(200);
const ruleFields = {
  name,
  content: z.string().trim().min(1).max(100000),
  description: z.string().max(10000).optional(),
  color: z.enum(RuleColor),
  tags: z.array(z.string().trim().min(1).max(100)).max(100).optional(),
  applicableTo: z
    .array(z.enum(RuleApplicability))
    .min(1)
    .max(Object.keys(RuleApplicability).length),
};

export function documentSummary(document: DocumentEnhanced) {
  return {
    documentId: document.id,
    title: document.title,
    directoryId: document.directoryId,
    generationStatus: document.generationStatus ?? 'completed',
    ...(document.generationError
      ? { generationError: document.generationError }
      : {}),
    description: document.description,
    sourceType: document.sourceType,
    status: document.status,
    tags: document.tags,
    url: studyForgeUrl(`document/${encodeURIComponent(document.id)}`),
  };
}

export function artifactSummary(
  kind: McpArtifactKind,
  doc: FirebaseFirestore.DocumentSnapshot,
) {
  return {
    artifactId: doc.id,
    kind,
    title: doc.get('title'),
    directoryId: doc.get('directoryId'),
    documentId: doc.get('documentId'),
    documentIds: doc.get('documentIds'),
    generationStatus: doc.get('generationStatus') ?? 'completed',
    generationError: doc.get('generationError'),
    url: studyForgeUrl(`${artifactRoutes[kind]}/${encodeURIComponent(doc.id)}`),
  };
}

export async function getArtifactRecord(
  userId: string,
  kind: McpArtifactKind,
  id: string,
) {
  const doc = await artifactCollection[kind](userId).doc(id).get();
  if (!doc.exists) throw new HttpsError('not-found', 'Artifact not found.');
  return doc;
}

function withSlideImageUrl(value: unknown): unknown {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('imageStoragePath' in value) ||
    typeof value.imageStoragePath !== 'string' ||
    !('imageDownloadToken' in value) ||
    typeof value.imageDownloadToken !== 'string'
  )
    return value;
  const host = process.env.FIREBASE_STORAGE_EMULATOR_HOST;
  const origin = host
    ? `http://${host}`
    : 'https://firebasestorage.googleapis.com';
  const path = encodeURIComponent(value.imageStoragePath);
  const token = encodeURIComponent(value.imageDownloadToken);
  return {
    ...value,
    imageUrl: `${origin}/v0/b/${getStorage().bucket().name}/o/${path}?alt=media&token=${token}`,
  };
}

async function requireRule(userId: string, ruleId: string) {
  const rule = await getRule(userId, ruleId);
  if (!rule) throw new HttpsError('not-found', 'Prompt not found.');
  return rule;
}

export function registerMcpLibraryTools(server: McpServer, userId: string) {
  server.registerTool(
    'create_directory',
    {
      description:
        'Create a StudyForge directory. Omit parentId to create at the library root.',
      inputSchema: {
        name: name.max(100),
        parentId: mcpId.nullish(),
        description: z.string().max(10000).optional(),
        color: z.string().max(100).optional(),
        icon: z.string().max(100).optional(),
      },
      annotations: writeTool,
    },
    (input) =>
      runTool('create_directory', async () => {
        await assertDirectoryExists(userId, input.parentId ?? undefined);
        return {
          directory: await directoryService.createDirectory(userId, input),
        };
      }),
  );

  server.registerTool(
    'get_directory',
    {
      description: 'Get directory metadata by ID.',
      inputSchema: { directoryId: mcpId },
      annotations: readOnly,
    },
    ({ directoryId }) =>
      runTool('get_directory', async () => {
        const directory = await directoryService.getDirectory(
          userId,
          directoryId,
        );
        if (!directory)
          throw new HttpsError('not-found', 'Directory not found.');
        return {
          directory,
          url: studyForgeUrl(`directory/${encodeURIComponent(directoryId)}`),
        };
      }),
  );

  server.registerTool(
    'get_directory_contents',
    {
      description:
        'List the documents, child directories and paginated artifacts in a directory. Omit directoryId for the library root.',
      inputSchema: {
        directoryId: mcpId.optional(),
        artifactLimit: limit,
        artifactCursor: cursor,
      },
      annotations: readOnly,
    },
    ({ directoryId, artifactLimit, artifactCursor }) =>
      runTool('get_directory_contents', async () => {
        await assertDirectoryExists(userId, directoryId);
        const contents =
          await directoryService.getDirectoryContentsWithArtifactSummaries(
            userId,
            directoryId ?? null,
            { includeRules: false, artifactLimit, artifactCursor },
          );
        return {
          ...contents,
          documents: contents.documents.map(documentSummary),
        };
      }),
  );

  server.registerTool(
    'get_directory_rules',
    {
      description:
        'Read prompts attached directly or inherited by a directory.',
      inputSchema: {
        directoryId: mcpId,
        applicableTo: z.enum(RuleApplicability).optional(),
      },
      annotations: readOnly,
    },
    ({ directoryId, applicableTo }) =>
      runTool('get_directory_rules', async () => {
        await assertDirectoryExists(userId, directoryId);
        return {
          ...(await resolveRulesForDirectory(
            userId,
            directoryId,
            applicableTo,
          )),
        };
      }),
  );

  server.registerTool(
    'list_rules',
    {
      description:
        'List saved prompts, optionally filtered by applicable operation.',
      inputSchema: {
        applicableTo: z.array(z.enum(RuleApplicability)).optional(),
      },
      annotations: readOnly,
    },
    ({ applicableTo }) =>
      runTool('list_rules', async () => {
        const rules = await getRules(userId);
        return {
          rules: applicableTo?.length
            ? rules.filter((rule) =>
                rule.applicableTo.some((value) => applicableTo.includes(value)),
              )
            : rules,
        };
      }),
  );

  server.registerTool(
    'get_rule',
    {
      description: 'Read a saved prompt and its directory attachments.',
      inputSchema: { ruleId: mcpId },
      annotations: readOnly,
    },
    ({ ruleId }) =>
      runTool('get_rule', async () => ({
        rule: await requireRule(userId, ruleId),
      })),
  );

  server.registerTool(
    'create_rule',
    {
      description: 'Create a saved prompt for the selected operations.',
      inputSchema: ruleFields,
      annotations: writeTool,
    },
    (input) =>
      runTool('create_rule', async () => ({
        rule: await createRule(userId, input),
      })),
  );

  server.registerTool(
    'update_rule',
    {
      description: 'Edit a saved prompt.',
      inputSchema: { ruleId: mcpId, ...z.object(ruleFields).partial().shape },
      annotations: writeTool,
    },
    (input) =>
      runTool('update_rule', async () => {
        await requireRule(userId, input.ruleId);
        return { rule: await updateRule(userId, input) };
      }),
  );

  server.registerTool(
    'attach_rule_to_directory',
    {
      description:
        'Attach a prompt to a directory. Pass alwaysApply=false to switch it off by default in that directory.',
      inputSchema: {
        directoryId: mcpId,
        ruleId: mcpId,
        alwaysApply: z.boolean().default(true),
      },
      annotations: writeTool,
    },
    (input) =>
      runTool('attach_rule_to_directory', async () => {
        await assertDirectoryExists(userId, input.directoryId);
        const rule = await requireRule(userId, input.ruleId);
        if (rule.applicableTo.includes(RuleApplicability.AGENT)) {
          throw new HttpsError(
            'invalid-argument',
            'Agent prompts cannot be attached to a directory.',
          );
        }
        await attachRuleToDirectory(userId, input.ruleId, input.directoryId, {
          alwaysApply: input.alwaysApply,
        });
        return input;
      }),
  );

  server.registerTool(
    'detach_rule_from_directory',
    {
      description: 'Remove a prompt attachment from a directory.',
      inputSchema: { directoryId: mcpId, ruleId: mcpId },
      annotations: writeTool,
    },
    (input) =>
      runTool('detach_rule_from_directory', async () => {
        await assertDirectoryExists(userId, input.directoryId);
        await requireRule(userId, input.ruleId);
        await detachRuleFromDirectory(userId, input.ruleId, input.directoryId);
        return { ...input, detached: true };
      }),
  );

  server.registerTool(
    'search_rule_blueprints',
    {
      description:
        'Find published prompt blueprints by keyword, operation, or tags.',
      inputSchema: {
        query: z.string().trim().max(1000).optional(),
        applicableTo: z.enum(RuleApplicability).optional(),
        tags: ruleFields.tags,
        limit,
      },
      annotations: readOnly,
    },
    (input) =>
      runTool('search_rule_blueprints', async () => ({
        blueprints: await searchRuleBlueprints(input),
      })),
  );

  server.registerTool(
    'create_rule_from_blueprint',
    {
      description:
        'Create a customized saved prompt from a published blueprint. Optionally attach it to a directory.',
      inputSchema: {
        ...ruleFields,
        color: ruleFields.color.optional(),
        applicableTo: ruleFields.applicableTo.optional(),
        blueprintId: mcpId,
        directoryId: mcpId.optional(),
        alwaysApply: z.boolean().optional(),
      },
      annotations: writeTool,
    },
    (input) =>
      runTool('create_rule_from_blueprint', async () => {
        await assertDirectoryExists(userId, input.directoryId);
        return { rule: await createRuleFromBlueprint(userId, input) };
      }),
  );

  server.registerTool(
    'list_artifacts',
    {
      description:
        'List study artifact summaries by kind, across the library or one directory. Pass nextCursor to continue.',
      inputSchema: {
        kind: z.enum(readableArtifactKinds),
        directoryId: mcpId.optional(),
        limit,
        cursor,
      },
      annotations: readOnly,
    },
    (input) =>
      runTool('list_artifacts', async () => {
        await assertDirectoryExists(userId, input.directoryId);
        const collection = artifactCollection[input.kind](userId);
        const query = input.directoryId
          ? collection.where('directoryId', '==', input.directoryId)
          : collection;
        const sort = { sortBy: 'createdAt', sortOrder: 'desc' } as const;
        const snapshot = await applyOrderedQueryWithCursor(
          query,
          sort,
          input.cursor,
        )
          .limit(input.limit + 1)
          .get();
        const page = snapshot.docs.slice(0, input.limit);
        const last = page.at(-1);
        return {
          artifacts: page.map((doc) => artifactSummary(input.kind, doc)),
          nextCursor:
            last && snapshot.size > input.limit
              ? encodeCursor(sort, last.get('createdAt'), last.id)
              : null,
        };
      }),
  );

  server.registerTool(
    'get_artifact',
    {
      description:
        'Read a generated artifact and check its status. Use nextOffset to read more questions, cards, or slides.',
      inputSchema: {
        kind: z.enum(readableArtifactKinds),
        artifactId: mcpId,
        offset: z.number().int().min(0).default(0),
        limit: z.number().int().min(1).max(100).default(10),
      },
      annotations: readOnly,
    },
    (input) =>
      runTool('get_artifact', async () => {
        const doc = await getArtifactRecord(
          userId,
          input.kind,
          input.artifactId,
        );
        const summary = artifactSummary(input.kind, doc);
        if (summary.generationStatus !== 'completed')
          return { ...summary, nextOffset: null };
        const field = artifactBodyFields[input.kind];
        const data = doc.get(field);
        const items: unknown[] = Array.isArray(data) ? data : [];
        const end = input.offset + input.limit;
        const page = items.slice(input.offset, end);
        return {
          ...summary,
          documentTitle: doc.get('documentTitle'),
          appliedRuleIds: doc.get('appliedRuleIds'),
          appliedDescriptionRuleIds: doc.get('appliedDescriptionRuleIds'),
          [field]:
            input.kind === 'slideDeck' ? page.map(withSlideImageUrl) : page,
          total: items.length,
          nextOffset: end < items.length ? end : null,
        };
      }),
  );

  server.registerTool(
    'update_diagram_quiz',
    {
      description:
        'Update a completed diagram quiz title or replace its questions.',
      inputSchema: {
        artifactId: mcpId,
        title: name.optional(),
        questions: z
          .array(
            z
              .object({
                question: z.string().min(1),
                diagrams: z.array(z.string()).length(4),
                diagramLabels: z.array(z.string()).length(4).optional(),
                correctAnswer: z.number().int().min(0).max(3),
                hint: z.string().optional(),
              })
              .passthrough(),
          )
          .max(100)
          .optional(),
      },
      annotations: writeTool,
    },
    ({ artifactId, ...updates }) =>
      runTool('update_diagram_quiz', async () => {
        if (updates.title === undefined && updates.questions === undefined) {
          throw new HttpsError(
            'invalid-argument',
            'Provide a new title or questions.',
          );
        }
        const ref = FirestorePaths.diagramQuiz(userId, artifactId);
        await ref.firestore.runTransaction(async (transaction) => {
          const doc = await transaction.get(ref);
          if (!doc.exists)
            throw new HttpsError('not-found', 'Diagram quiz not found.');
          if (
            artifactSummary('diagramQuiz', doc).generationStatus !== 'completed'
          ) {
            throw new HttpsError(
              'failed-precondition',
              'Wait for the diagram quiz to finish generating.',
            );
          }
          transaction.update(ref, {
            ...updates,
            updatedAt: new Date().toISOString(),
          });
        });
        return artifactSummary('diagramQuiz', await ref.get());
      }),
  );
}
