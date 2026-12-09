import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@study-forge/backend-directories/directory', () => ({
  directoryService: {
    getDirectory: vi.fn(),
    createDirectory: vi.fn(),
    validateDirectoryId: vi.fn(),
  },
}));

vi.mock('@study-forge/backend-directories/rule-crud', () => ({
  attachRuleToDirectory: vi.fn(),
  createRule: vi.fn(),
  detachRuleFromDirectory: vi.fn(),
  getRule: vi.fn(),
  getRules: vi.fn(),
  updateRule: vi.fn(),
}));

vi.mock('@study-forge/backend-documents/document-crud', () => ({
  DocumentCrudService: {
    getDocument: vi.fn(),
    getDocumentWithContent: vi.fn(),
    loadDocumentsWithContentForGeneration: vi.fn(),
    createDocument: vi.fn(),
    createPendingDocument: vi.fn(),
    failPendingDocument: vi.fn(),
  },
}));

vi.mock('@study-forge/backend-core/services/user-onboarding-service', () => ({
  claimStarterCourseDocument: vi.fn(),
  recordStarterCourseDirectory: vi.fn(),
  recordStarterCourseDocument: vi.fn(),
  releaseStarterCourseDocument: vi.fn(),
}));

vi.mock('./starter-course-tools', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./starter-course-tools')>()),
  attachStarterCourseRules: vi.fn(),
  waitForCooldown: vi.fn(),
}));

vi.mock('@study-forge/backend-generation/generation-enqueue', () => ({
  enqueueGenerationJob: vi.fn(),
}));

vi.mock('@study-forge/backend-generation/generation-limits', () => ({
  enforceCallableGenerationLimits: vi.fn(),
  enforceCallableSlideDeckGenerationLimits: vi.fn(),
  refundSlideDeckGenerationReservationsSafe: vi.fn(),
  refundUsageReservationSafe: vi.fn(),
}));

vi.mock('@study-forge/backend-artifacts/artifact-generation-records', () => ({
  createPendingQuiz: vi.fn(),
  failPendingQuiz: vi.fn(),
  createPendingFlashcardSet: vi.fn(),
  failPendingFlashcardSet: vi.fn(),
  createPendingDiagramQuiz: vi.fn(),
  createPendingSequenceQuiz: vi.fn(),
  createPendingMatchQuiz: vi.fn(),
  createPendingSlideDeck: vi.fn(),
  failPendingDiagramQuiz: vi.fn(),
  failPendingSequenceQuiz: vi.fn(),
  failPendingMatchQuiz: vi.fn(),
  failPendingSlideDeck: vi.fn(),
}));

vi.mock(
  '@study-forge/backend-generation/generation-job-payload-storage',
  () => ({
    GenerationJobPayloadStorage: {
      saveJson: vi.fn(),
    },
  }),
);

vi.mock('@study-forge/backend-generation/generation-jobs', () => ({
  GenerationJobsService: {
    newJobId: vi.fn(),
    createJob: vi.fn(),
  },
}));

vi.mock('@study-forge/backend-generation/generation-task-queue', () => ({
  enqueueGenerationJobTask: vi.fn(),
}));

vi.mock('@study-forge/backend-core/lib/firestore-paths', () => ({
  FirestorePaths: {
    documents: vi.fn(),
    quizzes: vi.fn(),
    directoryItems: vi.fn(),
  },
}));

vi.mock('@study-forge/backend-core/services/statistics', () => ({
  getStatisticsOverview: vi.fn(),
  getStatisticsQuizPerformance: vi.fn(),
  getStatisticsQuizDetail: vi.fn(),
}));

vi.mock('../knowledge/agent-knowledge-index-service', () => ({
  AgentKnowledgeIndexService: {
    searchKnowledge: vi.fn(),
  },
}));

vi.mock('../knowledge/agent-knowledge-lifecycle', () => ({
  AgentKnowledgeLifecycle: {
    indexDirectory: vi.fn(),
    indexDocument: vi.fn(),
    indexRule: vi.fn(),
  },
}));

import {
  DocumentSourceType,
  DocumentStatus,
  formatAgentQuestionAnswers,
  type DocumentEnhanced,
  type IAgentThreadMessage,
} from '@shared-types';
import { directoryService } from '@study-forge/backend-directories/directory';
import {
  attachRuleToDirectory,
  createRule,
  detachRuleFromDirectory,
  getRule,
  getRules,
  updateRule,
} from '@study-forge/backend-directories/rule-crud';
import { DocumentCrudService } from '@study-forge/backend-documents/document-crud';
import { enqueueGenerationJob } from '@study-forge/backend-generation/generation-enqueue';
import {
  enforceCallableGenerationLimits,
  enforceCallableSlideDeckGenerationLimits,
  refundSlideDeckGenerationReservationsSafe,
  refundUsageReservationSafe,
} from '@study-forge/backend-generation/generation-limits';
import type { IUsageReservation } from '@study-forge/backend-core/services/usage-limits-service';
import {
  createPendingQuiz,
  failPendingQuiz,
  createPendingFlashcardSet,
  failPendingFlashcardSet,
  createPendingDiagramQuiz,
  createPendingSequenceQuiz,
  createPendingMatchQuiz,
  createPendingSlideDeck,
  failPendingSlideDeck,
} from '@study-forge/backend-artifacts/artifact-generation-records';
import { GenerationJobPayloadStorage } from '@study-forge/backend-generation/generation-job-payload-storage';
import { GenerationJobsService } from '@study-forge/backend-generation/generation-jobs';
import { enqueueGenerationJobTask } from '@study-forge/backend-generation/generation-task-queue';
import { AgentKnowledgeLifecycle } from '../knowledge/agent-knowledge-lifecycle';
import { FirestorePaths } from '@study-forge/backend-core/lib/firestore-paths';
import {
  AGENT_MAX_REFERENCED_ITEMS,
  restoreReferencedItemsFromOutcomes,
  seedRuntimeContextFromTurn,
  createAgentToolDefinitions,
  executeAgentTool,
  resolveCreateDirectoryParentId,
  toAgentReadableDocumentContent,
  type AgentToolRuntimeContext,
} from './create-agent-tools';
import { createAgentToolSession } from './agent-tool-session';
import {
  DirectoryCreationQuestionRequired,
  resolveDirectoryCreationAnswer,
} from './directory-creation-question';
import { AgentRequestAbortedError } from '../runner/agent-request-abort';
import { emptyGenerationPlanCounts } from '../runner/agent-generation-plan';
import { HttpsError } from 'firebase-functions/v2/https';
import {
  claimStarterCourseDocument,
  recordStarterCourseDirectory,
  recordStarterCourseDocument,
  releaseStarterCourseDocument,
} from '@study-forge/backend-core/services/user-onboarding-service';
import {
  attachStarterCourseRules,
  waitForCooldown,
} from './starter-course-tools';

function createContext(
  overrides: Partial<AgentToolRuntimeContext> = {},
): AgentToolRuntimeContext {
  return {
    userId: 'user-1',
    scope: 'workspace',
    directoryIds: ['dir-1'],
    executedActions: [],
    proposedDeletes: [],
    referencedItems: [],
    seenItems: new Map(),
    generationBatchCounts: emptyGenerationPlanCounts(),
    ...overrides,
  };
}

function createTestDocument(
  overrides: Partial<DocumentEnhanced> = {},
): DocumentEnhanced {
  return {
    id: 'doc-1',
    userId: 'user-1',
    title: 'Supervised Learning',
    description: '',
    sourceType: DocumentSourceType.GENERATED,
    wordCount: 10,
    status: DocumentStatus.ACTIVE,
    storageUrl: '',
    storagePath: 'users/user-1/documents/doc-1/content.html',
    tags: [],
    directoryId: 'dir-1',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

function createTestUsageReservation(
  overrides: Partial<IUsageReservation> = {},
): IUsageReservation {
  return {
    id: 'reservation-1',
    userId: 'user-1',
    userGroupId: 'group-1',
    usageLimitsSetupId: 'setup-1',
    llmSetupId: 'llm-1',
    generationKind: 'quiz',
    credits: 5,
    includedCredits: 5,
    overageCredits: 0,
    overageAmountCents: 0,
    periodKey: '2026-08',
    status: 'pending',
    createdAt: '2026-08-26T00:00:00.000Z',
    ...overrides,
  };
}

it('shares only discovery and proposal tools with preview turns', async () => {
  const session = createAgentToolSession(
    createAgentToolDefinitions(
      createContext({
        libraryChanges: { proposalId: 'turn', threadId: 'chat' },
      }),
    ),
  );
  const names = session.listToolCatalog().map(({ name }) => name);
  expect(names).toEqual(
    expect.arrayContaining([
      'find_library_documents',
      'list_directories',
      'propose_library_changes',
      'propose_delete_rule',
    ]),
  );
  expect(session.listOpenAiTools().map((tool) => tool.function.name)).toEqual(
    names,
  );
  for (const name of [
    'create_directory',
    'create_document',
    'generate_quiz',
    'generate_slide_deck',
    'create_rule',
    'propose_delete_documents',
  ]) {
    expect(names).not.toContain(name);
    await expect(session.callTool(name, {})).rejects.toThrow('Unknown tool');
  }

  const standard = createAgentToolDefinitions(createContext()).map(
    ({ name }) => name,
  );
  expect(standard).toEqual(
    expect.arrayContaining([
      'create_directory',
      'create_document',
      'generate_quiz',
    ]),
  );
  expect(standard).not.toContain('propose_library_changes');
});

describe('createAgentToolDefinitions rule tools', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('calls attachRuleToDirectory with ruleId before directoryId', async () => {
    vi.mocked(attachRuleToDirectory).mockResolvedValue(undefined);
    vi.mocked(directoryService.getDirectory).mockResolvedValue({
      id: 'dir-1',
      userId: 'user-1',
      name: 'Python',
      parentId: null,
      path: '/Python',
      level: 0,
      documentCount: 0,
      childCount: 0,
      quizCount: 0,
      flashcardSetCount: 0,
      slideDeckCount: 0,
      ruleIds: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const context = createContext();
    const tools = createAgentToolDefinitions(context);
    await executeAgentTool(tools, 'attach_rule_to_directory', {
      directoryId: 'dir-1',
      ruleId: 'rule-1',
    });

    expect(attachRuleToDirectory).toHaveBeenCalledWith(
      'user-1',
      'rule-1',
      'dir-1',
      { alwaysApply: true },
    );
    expect(context.executedActions[0]?.summary).toBe(
      'Attached prompt to /Python',
    );

    await executeAgentTool(tools, 'attach_rule_to_directory', {
      directoryId: 'dir-1',
      ruleId: 'rule-1',
      alwaysApply: false,
    });
    expect(attachRuleToDirectory).toHaveBeenLastCalledWith(
      'user-1',
      'rule-1',
      'dir-1',
      { alwaysApply: false },
    );
  });

  it('calls detachRuleFromDirectory with ruleId before directoryId', async () => {
    vi.mocked(detachRuleFromDirectory).mockResolvedValue(undefined);

    const tools = createAgentToolDefinitions(createContext());
    await executeAgentTool(tools, 'detach_rule_from_directory', {
      directoryId: 'dir-1',
      ruleId: 'rule-1',
    });

    expect(detachRuleFromDirectory).toHaveBeenCalledWith(
      'user-1',
      'rule-1',
      'dir-1',
    );
  });

  it('updates rule applicableTo to slide_deck', async () => {
    vi.mocked(updateRule).mockResolvedValue({
      id: 'brvpfEU3yMK3nBvGOq1Z',
      userId: 'user-1',
      name: 'Slide-Deck Generation',
      content: 'content',
      color: 'purple',
      tags: [],
      applicableTo: ['slide_deck'],
      directoryIds: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const tools = createAgentToolDefinitions(createContext());
    const result = await executeAgentTool(tools, 'update_rule', {
      ruleId: 'brvpfEU3yMK3nBvGOq1Z',
      applicableTo: ['slide_deck'],
    });

    expect(updateRule).toHaveBeenCalledWith('user-1', {
      ruleId: 'brvpfEU3yMK3nBvGOq1Z',
      applicableTo: ['slide_deck'],
    });
    expect(AgentKnowledgeLifecycle.indexRule).toHaveBeenCalledWith(
      'user-1',
      'brvpfEU3yMK3nBvGOq1Z',
    );
    expect(result).toMatchObject({ applicableTo: ['slide_deck'] });
  });

  it('proposes deleting a rule by id', async () => {
    vi.mocked(getRule).mockResolvedValue({
      id: 'rule-1',
      userId: 'user-1',
      name: 'Test Rule',
      content: 'content',
      color: 'purple',
      tags: [],
      applicableTo: ['quiz'],
      directoryIds: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const context = createContext();
    const tools = createAgentToolDefinitions(context);
    await executeAgentTool(tools, 'propose_delete_rule', {
      ruleId: 'rule-1',
      reason: 'No longer needed',
    });

    expect(context.proposedDeletes).toEqual([
      {
        targetType: 'rule',
        targetId: 'rule-1',
        label: 'Test Rule',
        reason: 'No longer needed',
      },
    ]);
  });

  it('creates a rule with explicit applicableTo', async () => {
    vi.mocked(createRule).mockResolvedValue({
      id: 'rule-new',
      userId: 'user-1',
      name: 'Slide Rule',
      content: 'instructions',
      color: 'purple',
      tags: [],
      applicableTo: ['slide_deck'],
      directoryIds: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const tools = createAgentToolDefinitions(createContext());
    await executeAgentTool(tools, 'create_rule', {
      name: 'Slide Rule',
      content: 'instructions',
      applicableTo: ['slide_deck'],
    });

    expect(createRule).toHaveBeenCalledWith('user-1', {
      name: 'Slide Rule',
      content: 'instructions',
      description: '',
      color: 'purple',
      tags: [],
      applicableTo: ['slide_deck'],
    });
  });

  it('updates an agent prompt that already has the name instead of adding a second', async () => {
    const stored = {
      id: 'rule-agent',
      userId: 'user-1',
      name: 'Quiz Gap Recap',
      content: 'old',
      color: 'purple',
      tags: [],
      applicableTo: ['agent'],
      directoryIds: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    } as const;
    vi.mocked(getRules).mockResolvedValue([
      { ...stored, id: 'rule-doc', applicableTo: ['prompt'] },
      stored,
    ]);
    vi.mocked(updateRule).mockResolvedValue({ ...stored, content: 'new' });
    const context = createContext();

    const tools = createAgentToolDefinitions(context);
    const result = await executeAgentTool(tools, 'create_rule', {
      name: '  quiz gap   recap ',
      content: 'new',
      description: 'Gap-based recap',
      applicableTo: ['agent'],
    });

    expect(createRule).not.toHaveBeenCalled();
    expect(updateRule).toHaveBeenCalledWith('user-1', {
      ruleId: 'rule-agent',
      content: 'new',
      description: 'Gap-based recap',
    });
    expect(result).toMatchObject({
      id: 'rule-agent',
      note: expect.stringMatching(/already existed/),
    });
    expect(context.executedActions.at(-1)).toMatchObject({
      kind: 'update_rule',
      entityId: 'rule-agent',
    });
  });

  it('creates a new agent prompt when no agent prompt has the name', async () => {
    vi.mocked(getRules).mockResolvedValue([]);
    vi.mocked(createRule).mockResolvedValue({
      id: 'rule-new',
      userId: 'user-1',
      name: 'Quiz Gap Recap',
      content: 'text',
      color: 'purple',
      tags: [],
      applicableTo: ['agent'],
      directoryIds: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const tools = createAgentToolDefinitions(createContext());
    await executeAgentTool(tools, 'create_rule', {
      name: 'Quiz Gap Recap',
      content: 'text',
      applicableTo: ['agent'],
    });

    expect(createRule).toHaveBeenCalled();
    expect(updateRule).not.toHaveBeenCalled();
  });

  it('requires applicableTo', async () => {
    const tools = createAgentToolDefinitions(createContext());
    const createRuleTool = tools.find((tool) => tool.name === 'create_rule');
    expect(createRuleTool?.parameters.required).toContain('applicableTo');

    await expect(
      executeAgentTool(tools, 'create_rule', {
        name: 'Slide Rule',
        content: 'instructions',
      }),
    ).rejects.toThrow(/applicableTo is required/);
    expect(createRule).not.toHaveBeenCalled();
  });

  it('rejects retired applicability values', async () => {
    const tools = createAgentToolDefinitions(createContext());

    await expect(
      executeAgentTool(tools, 'create_rule', {
        name: 'Chat Rule',
        content: 'instructions',
        applicableTo: ['chat'],
      }),
    ).rejects.toThrow('Invalid applicability: chat');
    expect(createRule).not.toHaveBeenCalled();
  });
});

describe('createAgentToolDefinitions create_directory', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('creates at workspace root when parentId is omitted and nothing is open', async () => {
    vi.mocked(directoryService.createDirectory).mockResolvedValue({
      id: 'python-1',
      userId: 'user-1',
      name: 'Python',
      parentId: null,
      path: '/Python',
      level: 0,
      documentCount: 0,
      childCount: 0,
      quizCount: 0,
      flashcardSetCount: 0,
      slideDeckCount: 0,
      ruleIds: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const onEvent = vi.fn();
    const context = createContext({
      scope: 'workspace',
      directoryIds: ['aws-root', 'other-root'],
      onEvent,
    });
    const tools = createAgentToolDefinitions(context);
    await executeAgentTool(tools, 'create_directory', { name: 'Python' });

    expect(directoryService.createDirectory).toHaveBeenCalledWith('user-1', {
      name: 'Python',
      parentId: undefined,
      description: undefined,
    });
    expect(context.executedActions[0]?.summary).toBe(
      'Created directory "Python" at /Python',
    );
    expect(onEvent).toHaveBeenCalledWith({
      type: 'status',
      message: 'Creating directory "Python"...',
    });
    expect(onEvent).toHaveBeenCalledWith({
      type: 'action',
      action: expect.objectContaining({
        kind: 'create_directory',
        summary: 'Created directory "Python" at /Python',
      }),
    });
  });

  it('nests under active directory in directory scope when parentId is omitted', async () => {
    vi.mocked(directoryService.createDirectory).mockResolvedValue({
      id: 'screenshots-1',
      userId: 'user-1',
      name: 'Screenshots',
      parentId: 'python-1',
      path: '/Python/Screenshots',
      level: 1,
      documentCount: 0,
      childCount: 0,
      quizCount: 0,
      flashcardSetCount: 0,
      slideDeckCount: 0,
      ruleIds: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const context = createContext({
      scope: 'directory',
      directoryId: 'python-1',
      directoryIds: ['python-1'],
    });
    const tools = createAgentToolDefinitions(context);
    await executeAgentTool(tools, 'create_directory', { name: 'Screenshots' });

    expect(directoryService.createDirectory).toHaveBeenCalledWith('user-1', {
      name: 'Screenshots',
      parentId: 'python-1',
      description: undefined,
    });
    expect(context.directoryIds).toEqual(['python-1', 'screenshots-1']);
  });

  it('uses explicit parentId when provided in workspace scope', async () => {
    vi.mocked(directoryService.createDirectory).mockResolvedValue({
      id: 'screenshots-1',
      userId: 'user-1',
      name: 'Screenshots',
      parentId: 'python-1',
      path: '/Python/Screenshots',
      level: 1,
      documentCount: 0,
      childCount: 0,
      quizCount: 0,
      flashcardSetCount: 0,
      slideDeckCount: 0,
      ruleIds: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const context = createContext({
      scope: 'workspace',
      directoryIds: ['python-1', 'aws-root'],
    });
    const tools = createAgentToolDefinitions(context);
    await executeAgentTool(tools, 'create_directory', {
      name: 'Screenshots',
      parentId: 'python-1',
    });

    expect(directoryService.createDirectory).toHaveBeenCalledWith('user-1', {
      name: 'Screenshots',
      parentId: 'python-1',
      description: undefined,
    });
  });

  it('creates a separate course under Part3 and queues both documents there', async () => {
    const name = 'Claude Agent SDK & MCP Evaluation';
    vi.mocked(directoryService.createDirectory).mockResolvedValue({
      id: 'course',
      userId: 'user-1',
      name,
      parentId: 'part3',
      path: `/WebApps/Claude/Part3/${name}`,
      level: 3,
      documentCount: 0,
      childCount: 0,
      quizCount: 0,
      flashcardSetCount: 0,
      slideDeckCount: 0,
      diagramQuizCount: 0,
      ruleIds: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    vi.mocked(enforceCallableGenerationLimits).mockResolvedValue(
      createTestUsageReservation({ generationKind: 'documentFromPrompt' }),
    );
    vi.mocked(DocumentCrudService.createPendingDocument)
      .mockResolvedValueOnce('modules-1-2')
      .mockResolvedValueOnce('modules-3-4');
    vi.mocked(enqueueGenerationJob).mockResolvedValue('job-1');
    const tools = createAgentToolDefinitions(
      createContext({
        promptContext: {
          type: 'directory',
          directoryId: 'part3',
          path: '/WebApps/Claude/Part3',
        },
        documentSubmissionLimit: 2,
      }),
    );

    const directory = await executeAgentTool(tools, 'create_directory', {
      name,
    });
    expect(directory).toMatchObject({ id: 'course', parentId: 'part3' });
    expect(directoryService.createDirectory).toHaveBeenCalledExactlyOnceWith(
      'user-1',
      expect.objectContaining({ name, parentId: 'part3' }),
    );
    for (const title of ['Modules 1–2', 'Modules 3–4']) {
      await executeAgentTool(tools, 'create_document', {
        title,
        prompt: `Design a study document for ${title} on Agent SDK evaluation.`,
        directoryId: 'course',
      });
    }
    expect(enqueueGenerationJob).toHaveBeenCalledTimes(2);
    for (const recordId of ['modules-1-2', 'modules-3-4']) {
      expect(enqueueGenerationJob).toHaveBeenCalledWith(
        expect.objectContaining({ recordId, directoryId: 'course' }),
      );
    }
  });

  it.each(['root', ' / '])(
    'does not write a folder for an unapproved %s override',
    async (parentId) => {
      const tools = createAgentToolDefinitions(
        createContext({
          promptContext: { type: 'directory', directoryId: 'part3' },
        }),
      );
      await expect(
        executeAgentTool(tools, 'create_directory', {
          name: 'Course',
          parentId,
        }),
      ).rejects.toBeInstanceOf(DirectoryCreationQuestionRequired);
      expect(directoryService.createDirectory).not.toHaveBeenCalled();
      expect(enqueueGenerationJob).not.toHaveBeenCalled();
    },
  );
});

describe('resolveCreateDirectoryParentId', () => {
  const viewingHealwith = {
    type: 'directory' as const,
    directoryId: 'healwith-1',
    path: '/Healwith',
  };

  it('nests inside the folder the user is viewing in workspace scope', () => {
    const context = createContext({ promptContext: viewingHealwith });
    expect(resolveCreateDirectoryParentId(context, { name: 'Locks' })).toBe(
      'healwith-1',
    );
  });

  it("nests inside the open document's folder", () => {
    const context = createContext({
      promptContext: {
        type: 'document',
        documentId: 'doc-1',
        directoryId: 'healwith-1',
      },
    });
    expect(resolveCreateDirectoryParentId(context, { name: 'Locks' })).toBe(
      'healwith-1',
    );
  });

  it('goes to the top level when nothing with a folder is open', () => {
    expect(
      resolveCreateDirectoryParentId(createContext(), { name: 'Locks' }),
    ).toBeUndefined();
    expect(
      resolveCreateDirectoryParentId(
        createContext({
          promptContext: { type: 'document', documentId: 'doc-1' },
        }),
        { name: 'Locks' },
      ),
    ).toBeUndefined();
    expect(
      resolveCreateDirectoryParentId(
        createContext({ promptContext: { type: 'rule', ruleId: 'rule-1' } }),
        { name: 'Locks' },
      ),
    ).toBeUndefined();
  });

  it('goes to the top level for an explicit root when nothing is open', () => {
    const context = createContext();
    expect(
      resolveCreateDirectoryParentId(context, {
        name: 'Locks',
        parentId: 'root',
      }),
    ).toBeUndefined();
    expect(
      resolveCreateDirectoryParentId(context, {
        name: 'Locks',
        parentId: ' / ',
      }),
    ).toBeUndefined();
  });

  it('applies the latest destination answer only to the folder it names', () => {
    const question = new DirectoryCreationQuestionRequired('Locks', '/Healwith')
      .question;
    const history: IAgentThreadMessage[] = [
      {
        id: 'user-message',
        threadId: 'thread',
        turnId: 'turn',
        role: 'user',
        content: 'Create a course in a separate folder with two documents.',
        promptContext: viewingHealwith,
        createdAt: '2026-12-09T02:12:00Z',
      },
      {
        id: 'assistant-message',
        threadId: 'thread',
        turnId: 'turn',
        role: 'assistant',
        content: 'Choose where the new folder should go.',
        questions: [question],
        createdAt: '2026-12-09T02:12:17Z',
      },
    ];
    const answer = (label: string) =>
      resolveDirectoryCreationAnswer(
        formatAgentQuestionAnswers([{ question, answer: label }]),
        history,
      );
    const root = answer('Library root');
    expect(root?.originalRequest).toEqual(history[0]);
    const rootContext = createContext({
      promptContext: viewingHealwith,
      directoryCreationAnswer: root,
    });
    expect(
      resolveCreateDirectoryParentId(rootContext, { name: 'Locks' }),
    ).toBeUndefined();
    expect(() =>
      resolveCreateDirectoryParentId(rootContext, {
        name: 'Other',
        parentId: 'root',
      }),
    ).toThrow(DirectoryCreationQuestionRequired);

    const insideContext = createContext({
      promptContext: viewingHealwith,
      directoryCreationAnswer: answer('Inside /Healwith'),
    });
    expect(
      resolveCreateDirectoryParentId(insideContext, {
        name: 'Locks',
        parentId: 'root',
      }),
    ).toBe('healwith-1');
    expect(
      resolveDirectoryCreationAnswer('Library root', history),
    ).toBeUndefined();
  });

  it('uses an explicit parentId over the viewed folder', () => {
    const context = createContext({ promptContext: viewingHealwith });
    expect(
      resolveCreateDirectoryParentId(context, {
        name: 'Locks',
        parentId: 'aws-1',
      }),
    ).toBe('aws-1');
  });

  it('refuses a top-level folder in directory scope', () => {
    const context = createContext({
      scope: 'directory',
      directoryId: 'python-1',
      directoryIds: ['python-1'],
    });
    expect(() =>
      resolveCreateDirectoryParentId(context, {
        name: 'Locks',
        parentId: 'root',
      }),
    ).toThrow('Directory scope cannot create a top-level directory');
  });

  it('stays in the active directory in directory scope, whatever the UI shows', () => {
    const context = createContext({
      scope: 'directory',
      directoryId: 'python-1',
      directoryIds: ['python-1'],
      promptContext: viewingHealwith,
    });
    expect(resolveCreateDirectoryParentId(context, { name: 'Locks' })).toBe(
      'python-1',
    );
  });
});

describe('createAgentToolDefinitions get_document_content', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reads document body and strips HTML', async () => {
    vi.mocked(DocumentCrudService.getDocumentWithContent).mockResolvedValue({
      ...createTestDocument({
        title: 'Using Tools with LangChain',
        contentFormat: 'html',
      }),
      content: '<h1>Tools</h1><p>Use <code>tool.bind()</code> carefully.</p>',
    });

    const tools = createAgentToolDefinitions(createContext());
    const result = await executeAgentTool(tools, 'get_document_content', {
      documentId: 'doc-1',
    });

    expect(DocumentCrudService.getDocumentWithContent).toHaveBeenCalledWith(
      'user-1',
      'doc-1',
    );
    expect(result).toMatchObject({
      id: 'doc-1',
      title: 'Using Tools with LangChain',
      directoryId: 'dir-1',
      truncated: false,
      content: 'Tools Use tool.bind() carefully.',
    });
  });

  it('defaults to UI document context when documentId is omitted', async () => {
    vi.mocked(DocumentCrudService.getDocumentWithContent).mockResolvedValue({
      ...createTestDocument({
        id: 'doc-ui',
        title: 'Current Doc',
        wordCount: 3,
        storagePath: 'users/user-1/documents/doc-ui/content.html',
        contentFormat: 'markdown',
      }),
      content: 'plain source text',
    });

    const tools = createAgentToolDefinitions(
      createContext({
        promptContext: {
          type: 'document',
          documentId: 'doc-ui',
          directoryId: 'dir-1',
          label: 'Current Doc',
        },
      }),
    );
    const result = await executeAgentTool(tools, 'get_document_content', {});

    expect(DocumentCrudService.getDocumentWithContent).toHaveBeenCalledWith(
      'user-1',
      'doc-ui',
    );
    expect(result).toMatchObject({
      id: 'doc-ui',
      content: 'plain source text',
    });
  });

  it('rejects missing documentId without document UI context', async () => {
    const tools = createAgentToolDefinitions(createContext());
    await expect(
      executeAgentTool(tools, 'get_document_content', {}),
    ).rejects.toThrow(/documentId is required/);
  });
});

describe('toAgentReadableDocumentContent', () => {
  it('strips html tags', () => {
    expect(
      toAgentReadableDocumentContent('<p>Hello <b>world</b></p>', 'html'),
    ).toBe('Hello world');
  });
});

describe('createAgentToolDefinitions create_document', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('enqueues documentFromPrompt with inherited directory rules', async () => {
    vi.mocked(enforceCallableGenerationLimits).mockResolvedValue(
      createTestUsageReservation({
        id: 'reservation-1',
        generationKind: 'documentFromPrompt',
        credits: 20,
        includedCredits: 20,
      }),
    );
    vi.mocked(DocumentCrudService.createPendingDocument).mockResolvedValue(
      'doc-pending',
    );
    vi.mocked(enqueueGenerationJob).mockResolvedValue('job-1');

    const context = createContext({ directoryIds: ['dir-1'] });
    const tools = createAgentToolDefinitions(context);
    const result = await executeAgentTool(tools, 'create_document', {
      title: 'LangGraph Recap',
      prompt: 'Write a recap of quiz gaps with mermaid diagrams.',
      directoryId: 'dir-1',
    });

    expect(DocumentCrudService.createDocument).not.toHaveBeenCalled();
    expect(DocumentCrudService.createPendingDocument).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        directoryId: 'dir-1',
        title: 'LangGraph Recap',
        sourceType: 'generated',
      }),
    );
    expect(enqueueGenerationJob).toHaveBeenCalledWith({
      userId: 'user-1',
      directoryId: 'dir-1',
      recordId: 'doc-pending',
      kind: 'documentFromPrompt',
      usageReservationId: 'reservation-1',
      payload: {
        sourceKind: 'prompt',
        prompt: 'Write a recap of quiz gaps with mermaid diagrams.',
        title: 'LangGraph Recap',
        directoryId: 'dir-1',
        ruleResolutionMode: 'inherit-plus-explicit',
      },
    });
    expect(AgentKnowledgeLifecycle.indexDocument).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      id: 'doc-pending',
      documentId: 'doc-pending',
      title: 'LangGraph Recap',
      jobId: 'job-1',
      generationStatus: 'pending',
      ruleResolutionMode: 'inherit-plus-explicit',
    });
    expect(context.executedActions[0]?.summary).toBe(
      'Started document generation for "LangGraph Recap"',
    );
  });

  it('accepts text as an alias for prompt', async () => {
    vi.mocked(enforceCallableGenerationLimits).mockResolvedValue(
      createTestUsageReservation({
        id: 'reservation-1',
        generationKind: 'documentFromPrompt',
        credits: 20,
        includedCredits: 20,
      }),
    );
    vi.mocked(DocumentCrudService.createPendingDocument).mockResolvedValue(
      'doc-pending',
    );
    vi.mocked(enqueueGenerationJob).mockResolvedValue('job-1');

    const tools = createAgentToolDefinitions(createContext());
    await executeAgentTool(tools, 'create_document', {
      text: 'Create a recap covering yesterday quiz gaps.',
    });

    expect(enqueueGenerationJob).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({
          prompt: 'Create a recap covering yesterday quiz gaps.',
        }),
      }),
    );
  });

  it('queues explicit annotation corrections alongside source text and inherited rules', async () => {
    vi.mocked(enforceCallableGenerationLimits).mockResolvedValue(
      createTestUsageReservation({
        id: 'reservation-1',
        generationKind: 'documentFromPrompt',
        credits: 20,
        includedCredits: 20,
      }),
    );
    vi.mocked(DocumentCrudService.createPendingDocument).mockResolvedValue(
      'doc-corrected',
    );
    vi.mocked(enqueueGenerationJob).mockResolvedValue('job-corrected');
    const instructions =
      'Use exactly [Chinese] (Pinyin, English). Example: [了解] (liǎo jiě, understand).';
    await executeAgentTool(
      createAgentToolDefinitions(createContext()),
      'create_document',
      {
        title: '93',
        prompt: 'Original source text: 了解函式如何運作。',
        generationInstructions: instructions,
      },
    );
    expect(enqueueGenerationJob).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({
          prompt: `Original source text: 了解函式如何運作。\n\nExplicit user requirements for this generation:\n${instructions}`,
          ruleResolutionMode: 'inherit-plus-explicit',
        }),
      }),
    );
  });

  it('rejects an extra submission before writing or reserving credits', async () => {
    const tools = createAgentToolDefinitions(
      createContext({
        documentSubmissionLimit: 1,
        generationBatchCounts: { ...emptyGenerationPlanCounts(), documents: 1 },
      }),
    );

    await expect(
      executeAgentTool(tools, 'create_document', {
        prompt: 'Write another lesson about trace anatomy.',
        directoryId: 'dir-1',
      }),
    ).rejects.toThrow(
      'All requested document submissions are already accounted for.',
    );

    expect(enforceCallableGenerationLimits).not.toHaveBeenCalled();
    expect(DocumentCrudService.createPendingDocument).not.toHaveBeenCalled();
  });

  it('does not reserve usage when the request is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const tools = createAgentToolDefinitions(
      createContext({ abortSignal: controller.signal }),
    );

    await expect(
      executeAgentTool(tools, 'create_document', {
        title: 'LangGraph Recap',
        prompt: 'Write a recap of quiz gaps with mermaid diagrams.',
        directoryId: 'dir-1',
      }),
    ).rejects.toThrow(AgentRequestAbortedError);

    expect(enforceCallableGenerationLimits).not.toHaveBeenCalled();
    expect(enqueueGenerationJob).not.toHaveBeenCalled();
  });

  it('refunds the reservation and skips enqueue when abort happens after reserve', async () => {
    const controller = new AbortController();
    vi.mocked(enforceCallableGenerationLimits).mockImplementation(async () => {
      controller.abort();
      return createTestUsageReservation({
        id: 'reservation-1',
        generationKind: 'documentFromPrompt',
        credits: 20,
        includedCredits: 20,
      });
    });
    vi.mocked(refundUsageReservationSafe).mockResolvedValue(undefined);

    const tools = createAgentToolDefinitions(
      createContext({ abortSignal: controller.signal }),
    );

    await expect(
      executeAgentTool(tools, 'create_document', {
        title: 'LangGraph Recap',
        prompt: 'Write a recap of quiz gaps with mermaid diagrams.',
        directoryId: 'dir-1',
      }),
    ).rejects.toThrow(AgentRequestAbortedError);

    expect(DocumentCrudService.createPendingDocument).not.toHaveBeenCalled();
    expect(enqueueGenerationJob).not.toHaveBeenCalled();
    expect(refundUsageReservationSafe).toHaveBeenCalledWith(
      'user-1',
      'reservation-1',
    );
  });
});

describe('createAgentToolDefinitions generate_quiz', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reserves quiz credits and attaches the reservation to the job', async () => {
    vi.mocked(DocumentCrudService.getDocument).mockResolvedValue(
      createTestDocument(),
    );
    vi.mocked(enforceCallableGenerationLimits).mockResolvedValue(
      createTestUsageReservation({ id: 'quiz-reservation-1' }),
    );
    vi.mocked(createPendingQuiz).mockResolvedValue('quiz-pending');
    vi.mocked(enqueueGenerationJob).mockResolvedValue('quiz-job-1');

    const context = createContext({ directoryIds: ['dir-1'] });
    const tools = createAgentToolDefinitions(context);
    const result = await executeAgentTool(tools, 'generate_quiz', {
      documentId: 'doc-1',
      title: 'Supervised Learning Quiz',
      questionCount: 8,
    });

    expect(enforceCallableGenerationLimits).toHaveBeenCalledWith(
      'user-1',
      'quiz',
    );
    expect(createPendingQuiz).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        directoryId: 'dir-1',
        documentId: 'doc-1',
        title: 'Supervised Learning Quiz',
      }),
    );
    expect(enqueueGenerationJob).toHaveBeenCalledWith({
      userId: 'user-1',
      directoryId: 'dir-1',
      recordId: 'quiz-pending',
      kind: 'quiz',
      usageReservationId: 'quiz-reservation-1',
      payload: {
        documentIds: ['doc-1'],
        title: 'Supervised Learning Quiz',
        questionCount: 8,
      },
    });
    expect(result).toEqual({ quizId: 'quiz-pending', jobId: 'quiz-job-1' });
    expect(context.executedActions[0]?.summary).toBe(
      'Started quiz generation for "Supervised Learning"',
    );
  });

  it('does not create a pending quiz when credit reservation fails', async () => {
    vi.mocked(DocumentCrudService.getDocument).mockResolvedValue(
      createTestDocument(),
    );
    vi.mocked(enforceCallableGenerationLimits).mockRejectedValue(
      new Error('You do not have enough credits for this action.'),
    );

    const tools = createAgentToolDefinitions(createContext());
    await expect(
      executeAgentTool(tools, 'generate_quiz', { documentId: 'doc-1' }),
    ).rejects.toThrow('enough credits');

    expect(createPendingQuiz).not.toHaveBeenCalled();
    expect(enqueueGenerationJob).not.toHaveBeenCalled();
  });

  it('refunds the reservation and fails the pending quiz when enqueue fails', async () => {
    vi.mocked(DocumentCrudService.getDocument).mockResolvedValue(
      createTestDocument(),
    );
    vi.mocked(enforceCallableGenerationLimits).mockResolvedValue(
      createTestUsageReservation({ id: 'quiz-reservation-1' }),
    );
    vi.mocked(createPendingQuiz).mockResolvedValue('quiz-pending');
    vi.mocked(enqueueGenerationJob).mockRejectedValue(
      new Error('queue unavailable'),
    );
    vi.mocked(failPendingQuiz).mockResolvedValue(undefined);
    vi.mocked(refundUsageReservationSafe).mockResolvedValue(undefined);

    const tools = createAgentToolDefinitions(createContext());
    await expect(
      executeAgentTool(tools, 'generate_quiz', { documentId: 'doc-1' }),
    ).rejects.toThrow('queue unavailable');

    expect(failPendingQuiz).toHaveBeenCalledWith(
      'user-1',
      'quiz-pending',
      'queue unavailable',
    );
    expect(refundUsageReservationSafe).toHaveBeenCalledWith(
      'user-1',
      'quiz-reservation-1',
    );
  });

  it('refunds the reservation and skips enqueue when abort happens after reserve', async () => {
    const controller = new AbortController();
    vi.mocked(DocumentCrudService.getDocument).mockResolvedValue(
      createTestDocument(),
    );
    vi.mocked(enforceCallableGenerationLimits).mockImplementation(async () => {
      controller.abort();
      return createTestUsageReservation({ id: 'quiz-reservation-1' });
    });
    vi.mocked(refundUsageReservationSafe).mockResolvedValue(undefined);

    const tools = createAgentToolDefinitions(
      createContext({ abortSignal: controller.signal }),
    );

    await expect(
      executeAgentTool(tools, 'generate_quiz', { documentId: 'doc-1' }),
    ).rejects.toThrow(AgentRequestAbortedError);

    expect(createPendingQuiz).not.toHaveBeenCalled();
    expect(enqueueGenerationJob).not.toHaveBeenCalled();
    expect(refundUsageReservationSafe).toHaveBeenCalledWith(
      'user-1',
      'quiz-reservation-1',
    );
  });
});

describe('createAgentToolDefinitions generate_flashcards', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reserves flashcard credits and enqueues an artifactAgent job', async () => {
    vi.mocked(DocumentCrudService.getDocumentWithContent).mockResolvedValue(
      createTestDocument({ content: '# Notes\nContent' }),
    );
    vi.mocked(directoryService.validateDirectoryId).mockResolvedValue(
      undefined,
    );
    vi.mocked(enforceCallableGenerationLimits).mockResolvedValue(
      createTestUsageReservation({ id: 'flashcard-reservation-1' }),
    );
    vi.mocked(createPendingFlashcardSet).mockResolvedValue('flashcard-pending');
    vi.mocked(GenerationJobsService.newJobId).mockReturnValue(
      'flashcard-job-1',
    );
    vi.mocked(GenerationJobPayloadStorage.saveJson).mockResolvedValue(
      'users/user-1/generationJobs/flashcard-job-1/payload.json',
    );
    vi.mocked(GenerationJobsService.createJob).mockResolvedValue(undefined);
    vi.mocked(enqueueGenerationJobTask).mockResolvedValue(undefined);

    const context = createContext({ directoryIds: ['dir-1'] });
    const tools = createAgentToolDefinitions(context);
    const result = await executeAgentTool(tools, 'generate_flashcards', {
      documentIds: ['doc-1'],
      title: 'Key Terms',
    });

    expect(enforceCallableGenerationLimits).toHaveBeenCalledWith(
      'user-1',
      'flashcards',
    );
    expect(createPendingFlashcardSet).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        directoryId: 'dir-1',
        documentId: 'doc-1',
        title: 'Key Terms',
      }),
    );
    expect(GenerationJobsService.createJob).toHaveBeenCalledWith(
      expect.objectContaining({
        jobId: 'flashcard-job-1',
        kind: 'artifactAgent',
        artifactKind: 'flashcards',
        usageReservationId: 'flashcard-reservation-1',
      }),
    );
    expect(result).toEqual({
      flashcardSetId: 'flashcard-pending',
      jobId: 'flashcard-job-1',
    });
    expect(context.generationBatchCounts.flashcardSets).toBe(1);
  });

  it('refunds flashcard credits when enqueue fails', async () => {
    vi.mocked(DocumentCrudService.getDocumentWithContent).mockResolvedValue(
      createTestDocument({ content: '# Notes\nContent' }),
    );
    vi.mocked(directoryService.validateDirectoryId).mockResolvedValue(
      undefined,
    );
    vi.mocked(enforceCallableGenerationLimits).mockResolvedValue(
      createTestUsageReservation({ id: 'flashcard-reservation-1' }),
    );
    vi.mocked(createPendingFlashcardSet).mockResolvedValue('flashcard-pending');
    vi.mocked(GenerationJobsService.newJobId).mockReturnValue(
      'flashcard-job-1',
    );
    vi.mocked(GenerationJobPayloadStorage.saveJson).mockRejectedValue(
      new Error('queue unavailable'),
    );
    vi.mocked(failPendingFlashcardSet).mockResolvedValue(undefined);
    vi.mocked(refundUsageReservationSafe).mockResolvedValue(undefined);

    const tools = createAgentToolDefinitions(createContext());
    await expect(
      executeAgentTool(tools, 'generate_flashcards', {
        documentIds: ['doc-1'],
      }),
    ).rejects.toThrow('queue unavailable');

    expect(failPendingFlashcardSet).toHaveBeenCalledWith(
      'user-1',
      'flashcard-pending',
      'queue unavailable',
    );
    expect(refundUsageReservationSafe).toHaveBeenCalledWith(
      'user-1',
      'flashcard-reservation-1',
    );
  });
});

describe('createAgentToolDefinitions present_items', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function mockDirectoryItems(rows: Array<Record<string, unknown>>): void {
    const get = vi.fn().mockResolvedValue({
      docs: rows.map((row, index) => ({
        id: `item-${index}`,
        data: () => row,
      })),
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Firestore query mock boundary
    vi.mocked(FirestorePaths.directoryItems).mockReturnValue({ get } as any);
  }

  it('presents artifacts returned by list_artifacts and emits reference events', async () => {
    mockDirectoryItems([
      { itemType: 'flashcard', sourceId: 'fc-1', title: 'Organelles' },
      { itemType: 'document', sourceId: 'doc-1', title: 'Notes' },
      { itemType: 'subdirectory', sourceId: 'dir-2', title: 'Child' },
    ]);
    const onEvent = vi.fn();
    const context = createContext({ onEvent });
    const tools = createAgentToolDefinitions(context);

    const listed = await executeAgentTool(tools, 'list_artifacts', {});
    expect(listed).toEqual([
      expect.objectContaining({
        itemType: 'flashcard',
        id: 'fc-1',
        title: 'Organelles',
        directoryId: 'dir-1',
      }),
    ]);

    const result = await executeAgentTool(tools, 'present_items', {
      items: [{ itemType: 'flashcard', id: 'fc-1' }],
    });

    expect(result).toMatchObject({ presented: [{ id: 'fc-1' }], rejected: [] });
    expect(context.referencedItems).toEqual([
      {
        itemType: 'flashcard',
        id: 'fc-1',
        title: 'Organelles',
        directoryId: 'dir-1',
      },
    ]);
    expect(onEvent).toHaveBeenCalledWith({
      type: 'reference',
      item: {
        itemType: 'flashcard',
        id: 'fc-1',
        title: 'Organelles',
        directoryId: 'dir-1',
      },
    });
  });

  it('rejects ids that no tool returned this turn', async () => {
    const context = createContext();
    const tools = createAgentToolDefinitions(context);

    const result = await executeAgentTool(tools, 'present_items', {
      items: [{ itemType: 'document', id: 'invented-id' }],
    });

    expect(result).toMatchObject({
      presented: [],
      rejected: ['document:invented-id'],
    });
    expect(context.referencedItems).toEqual([]);
  });

  it('presents a document read with get_document_content once, even if requested twice', async () => {
    vi.mocked(DocumentCrudService.getDocumentWithContent).mockResolvedValue({
      ...createTestDocument({ title: 'Mitochondria' }),
      content: 'ATP',
    });
    const context = createContext();
    const tools = createAgentToolDefinitions(context);
    await executeAgentTool(tools, 'get_document_content', {
      documentId: 'doc-1',
    });

    await executeAgentTool(tools, 'present_items', {
      items: [
        { itemType: 'document', id: 'doc-1' },
        { itemType: 'document', id: 'doc-1' },
      ],
    });

    expect(context.referencedItems).toEqual([
      {
        itemType: 'document',
        id: 'doc-1',
        title: 'Mitochondria',
        directoryId: 'dir-1',
      },
    ]);
  });

  it('caps presented items per turn', async () => {
    mockDirectoryItems(
      Array.from({ length: AGENT_MAX_REFERENCED_ITEMS + 3 }, (_, index) => ({
        itemType: 'quiz',
        sourceId: `quiz-${index}`,
        title: `Quiz ${index}`,
      })),
    );
    const context = createContext();
    const tools = createAgentToolDefinitions(context);
    await executeAgentTool(tools, 'list_artifacts', {});

    await executeAgentTool(tools, 'present_items', {
      items: Array.from(
        { length: AGENT_MAX_REFERENCED_ITEMS + 3 },
        (_, index) => ({
          itemType: 'quiz',
          id: `quiz-${index}`,
        }),
      ),
    });

    expect(context.referencedItems).toHaveLength(AGENT_MAX_REFERENCED_ITEMS);
  });

  it('reports items dropped by the per-reply cap', async () => {
    mockDirectoryItems(
      Array.from({ length: AGENT_MAX_REFERENCED_ITEMS + 2 }, (_, index) => ({
        itemType: 'quiz',
        sourceId: `quiz-${index}`,
        title: `Quiz ${index}`,
      })),
    );
    const tools = createAgentToolDefinitions(createContext());
    await executeAgentTool(tools, 'list_artifacts', {});

    const result = await executeAgentTool(tools, 'present_items', {
      items: Array.from(
        { length: AGENT_MAX_REFERENCED_ITEMS + 2 },
        (_, index) => ({
          itemType: 'quiz',
          id: `quiz-${index}`,
        }),
      ),
    });

    expect(result).toMatchObject({
      overLimit: [
        `quiz:quiz-${AGENT_MAX_REFERENCED_ITEMS}`,
        `quiz:quiz-${AGENT_MAX_REFERENCED_ITEMS + 1}`,
      ],
    });
  });

  it('rejects list_artifacts for an unknown directory even in workspace scope', async () => {
    const tools = createAgentToolDefinitions(
      createContext({ scope: 'workspace', directoryIds: ['dir-1'] }),
    );

    await expect(
      executeAgentTool(tools, 'list_artifacts', {
        directoryId: 'dir-1/items/x',
      }),
    ).rejects.toThrow('outside the active agent scope');
  });

  it('restores seen and presented items from checkpointed outcomes after a resume', async () => {
    const context = createContext();
    restoreReferencedItemsFromOutcomes(context, [
      {
        name: 'list_artifacts',
        ok: true,
        result: [
          {
            itemType: 'flashcard',
            id: 'fc-1',
            title: 'Organelles',
            directoryId: 'dir-1',
          },
        ],
      },
      {
        name: 'list_documents',
        ok: true,
        result: [{ id: 'doc-1', title: 'Mitochondria', directoryId: 'dir-1' }],
      },
      {
        name: 'present_items',
        ok: true,
        result: {
          presented: [
            { itemType: 'flashcard', id: 'fc-1', title: 'Organelles' },
          ],
        },
      },
      { name: 'list_documents', ok: false, error: 'boom' },
      'not-an-outcome',
    ]);

    expect(context.referencedItems).toEqual([
      {
        itemType: 'flashcard',
        id: 'fc-1',
        title: 'Organelles',
        directoryId: 'dir-1',
      },
    ]);

    const tools = createAgentToolDefinitions(context);
    const result = await executeAgentTool(tools, 'present_items', {
      items: [{ itemType: 'document', id: 'doc-1' }],
    });
    expect(result).toMatchObject({
      presented: [{ id: 'doc-1' }],
      rejected: [],
    });
  });

  it('rejects list_artifacts for a directory outside directory scope', async () => {
    const context = createContext({
      scope: 'directory',
      directoryIds: ['dir-1'],
    });
    const tools = createAgentToolDefinitions(context);

    await expect(
      executeAgentTool(tools, 'list_artifacts', { directoryId: 'other-dir' }),
    ).rejects.toThrow('outside the active agent scope');
  });
});

describe('seedRuntimeContextFromTurn', () => {
  it('restores lists and generation counts from an earlier attempt', () => {
    const context = {
      executedActions: [],
      proposedDeletes: [],
      referencedItems: [],
      seenItems: new Map(),
      generationBatchCounts: emptyGenerationPlanCounts(),
    };

    seedRuntimeContextFromTurn(context, {
      executedActions: [
        { kind: 'create_document', summary: 'Doc A', entityId: 'doc-a' },
        { kind: 'create_document', summary: 'Doc B', entityId: 'doc-b' },
        { kind: 'generate_quiz', summary: 'Quiz', entityId: 'quiz-1' },
        {
          kind: 'generate_match_quiz',
          summary: 'Match quiz',
          entityId: 'match-1',
        },
        {
          kind: 'generate_slide_deck',
          summary: 'Slide deck',
          entityId: 'deck-1',
        },
        { kind: 'create_directory', summary: 'Folder', entityId: 'dir-1' },
      ],
      proposedDeletes: [
        { targetType: 'document', targetId: 'doc-old', label: 'Old doc' },
      ],
      referencedItems: [
        { itemType: 'document', id: 'doc-a', title: 'Doc A' },
        { itemType: 'document', id: 'doc-a', title: 'Doc A' },
      ],
    });

    expect(context.generationBatchCounts).toEqual({
      ...emptyGenerationPlanCounts(),
      documents: 2,
      quizzes: 1,
      matchQuizzes: 1,
      slideDecks: 1,
    });
    expect(context.executedActions).toHaveLength(6);
    expect(context.proposedDeletes).toHaveLength(1);
    expect(context.referencedItems).toEqual([
      { itemType: 'document', id: 'doc-a', title: 'Doc A' },
    ]);
    expect(context.seenItems.has('document:doc-a')).toBe(true);
  });
});

describe('workspace artifact generation tools', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(
      DocumentCrudService.loadDocumentsWithContentForGeneration,
    ).mockResolvedValue([
      { doc: createTestDocument(), content: 'learning '.repeat(55) },
    ]);
    vi.mocked(enforceCallableGenerationLimits).mockResolvedValue(
      createTestUsageReservation(),
    );
    vi.mocked(enforceCallableSlideDeckGenerationLimits).mockResolvedValue({
      usageReservation: createTestUsageReservation({
        generationKind: 'slideDeckText',
        credits: 30,
      }),
      dailySlideDeckReservation: {
        id: 'daily-slot',
        userId: 'user-1',
        dayKey: '2026-08-26',
        status: 'pending',
        createdAt: '2026-08-26T00:00:00.000Z',
      },
    });
    vi.mocked(enqueueGenerationJob).mockResolvedValue('job-1');
  });

  it.each([
    {
      tool: 'generate_diagram_quiz',
      itemType: 'diagramQuiz',
      jobKind: 'artifactAgent',
      createPending: createPendingDiagramQuiz,
      payload: {
        artifactKind: 'diagramQuiz',
        recordId: 'artifact-1',
        artifactPayload: { diagramQuizName: 'Review' },
      },
    },
    {
      tool: 'generate_sequence_quiz',
      itemType: 'sequenceQuiz',
      jobKind: 'sequenceQuiz',
      createPending: createPendingSequenceQuiz,
      payload: { sequenceQuizName: 'Review' },
    },
    {
      tool: 'generate_match_quiz',
      itemType: 'matchQuiz',
      jobKind: 'matchQuiz',
      createPending: createPendingMatchQuiz,
      payload: { matchQuizName: 'Review' },
    },
    {
      tool: 'generate_slide_deck',
      itemType: 'slideDeck',
      jobKind: 'slideDeck',
      createPending: createPendingSlideDeck,
      payload: {},
    },
  ])(
    'queues $tool with its existing job and presents the saved artifact',
    async ({ tool, itemType, jobKind, createPending, payload }) => {
      vi.mocked(createPending).mockResolvedValue('artifact-1');
      const context = createContext();
      const tools = createAgentToolDefinitions(context);
      const result = await executeAgentTool(tools, tool, {
        documentIds: ['doc-1'],
        title: ' Review ',
        additionalPrompt: 'Use real examples',
      });

      expect(
        DocumentCrudService.loadDocumentsWithContentForGeneration,
      ).toHaveBeenCalledWith('user-1', ['doc-1'], { requireCompleted: true });
      expect(createPending).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-1',
          documentId: 'doc-1',
          directoryId: 'dir-1',
          title: 'Review',
        }),
      );
      if (itemType === 'slideDeck') {
        expect(enforceCallableSlideDeckGenerationLimits).toHaveBeenCalledWith(
          'user-1',
        );
        expect(enforceCallableGenerationLimits).not.toHaveBeenCalled();
      } else {
        expect(enforceCallableGenerationLimits).toHaveBeenCalledWith(
          'user-1',
          itemType,
        );
      }
      expect(enqueueGenerationJob).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-1',
          directoryId: 'dir-1',
          recordId: 'artifact-1',
          kind: jobKind,
          usageReservationId: 'reservation-1',
          dailySlideDeckReservationId:
            itemType === 'slideDeck' ? 'daily-slot' : undefined,
          payload: {
            ...payload,
            documentIds: ['doc-1'],
            title: 'Review',
            directoryId: 'dir-1',
            additionalPrompt: 'Use real examples',
            ruleResolutionMode: 'inherit-plus-explicit',
          },
        }),
      );
      expect(result).toMatchObject({
        artifactId: 'artifact-1',
        jobId: 'job-1',
        itemType,
        generationStatus: 'pending',
      });
      expect(context.executedActions).toEqual([
        expect.objectContaining({
          kind: tool,
          entityId: 'artifact-1',
          jobId: 'job-1',
        }),
      ]);
      await executeAgentTool(tools, 'present_items', {
        items: [{ itemType, id: 'artifact-1' }],
      });
      expect(context.referencedItems).toEqual([
        { itemType, id: 'artifact-1', title: 'Review', directoryId: 'dir-1' },
      ]);
    },
  );

  it('rejects mixed directories and duplicate source IDs before reserving credits', async () => {
    vi.mocked(
      DocumentCrudService.loadDocumentsWithContentForGeneration,
    ).mockResolvedValueOnce([
      { doc: createTestDocument(), content: 'first' },
      {
        doc: createTestDocument({ id: 'doc-2', directoryId: 'dir-2' }),
        content: 'second',
      },
    ]);
    const tools = createAgentToolDefinitions(createContext());
    await expect(
      executeAgentTool(tools, 'generate_slide_deck', {
        documentIds: ['doc-1', 'doc-2'],
      }),
    ).rejects.toThrow(/same directory/);
    await expect(
      executeAgentTool(tools, 'generate_match_quiz', {
        documentIds: ['doc-1', 'doc-1'],
      }),
    ).rejects.toThrow(/valid and unique/);
    expect(enforceCallableGenerationLimits).not.toHaveBeenCalled();
    expect(enforceCallableSlideDeckGenerationLimits).not.toHaveBeenCalled();
  });

  it('does not create a pending record when the slide quota is exhausted', async () => {
    vi.mocked(enforceCallableSlideDeckGenerationLimits).mockRejectedValueOnce(
      new Error('Daily slide deck limit reached.'),
    );
    const context = createContext();
    await expect(
      executeAgentTool(
        createAgentToolDefinitions(context),
        'generate_slide_deck',
        { documentIds: ['doc-1'] },
      ),
    ).rejects.toThrow(/Daily slide deck limit/);
    expect(createPendingSlideDeck).not.toHaveBeenCalled();
    expect(context.generationBatchCounts.slideDecks).toBe(0);
  });

  it('fails the pending deck and refunds credits and the daily slot if queueing fails', async () => {
    vi.mocked(createPendingSlideDeck).mockResolvedValue('deck-1');
    vi.mocked(failPendingSlideDeck).mockResolvedValue(undefined);
    vi.mocked(enqueueGenerationJob).mockRejectedValueOnce(
      new Error('Queue unavailable'),
    );
    const context = createContext();
    await expect(
      executeAgentTool(
        createAgentToolDefinitions(context),
        'generate_slide_deck',
        { documentIds: ['doc-1'] },
      ),
    ).rejects.toThrow('Queue unavailable');
    expect(failPendingSlideDeck).toHaveBeenCalledWith(
      'user-1',
      'deck-1',
      'Queue unavailable',
    );
    expect(refundSlideDeckGenerationReservationsSafe).toHaveBeenCalledWith({
      userId: 'user-1',
      usageReservationId: 'reservation-1',
      dailySlideDeckReservationId: 'daily-slot',
    });
    expect(context.generationBatchCounts.slideDecks).toBe(0);
    expect(context.executedActions).toEqual([]);
  });
});

describe('starter course tools', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(enforceCallableGenerationLimits).mockResolvedValue(
      createTestUsageReservation({
        id: 'reservation-free',
        generationKind: 'documentFromPrompt',
        credits: 0,
        includedCredits: 0,
      }),
    );
    vi.mocked(DocumentCrudService.createPendingDocument).mockResolvedValue(
      'doc-starter',
    );
    vi.mocked(enqueueGenerationJob).mockResolvedValue('job-starter');
    vi.mocked(claimStarterCourseDocument).mockResolvedValue({ allowed: true });
  });

  function starterContext(
    starter: Partial<
      NonNullable<AgentToolRuntimeContext['starterCourse']>
    > = {},
  ): AgentToolRuntimeContext {
    return createContext({
      directoryIds: ['sample-dir'],
      starterCourse: {
        threadId: 'thread-starter',
        phase: 'build',
        sampleDirectoryId: 'sample-dir',
        directoryId: 'course-dir',
        documentsRemaining: 2,
        ...starter,
      },
    });
  }

  const prompt = 'A beginner overview of Spanish greetings and pronunciation.';

  it('offers no folder or document tools while asking questions', () => {
    const names = createAgentToolDefinitions(
      starterContext({ phase: 'ask' }),
    ).map((tool) => tool.name);
    expect(names).not.toContain('create_document');
    expect(names).not.toContain('create_directory');
    expect(names).toContain('list_directories');
  });

  it('hides quiz and flashcard tools', () => {
    const names = createAgentToolDefinitions(starterContext()).map(
      (tool) => tool.name,
    );
    expect(names).not.toContain('generate_quiz');
    expect(names).not.toContain('generate_flashcards');
    expect(names).not.toContain('generate_slide_deck');
    expect(names).not.toContain('generate_match_quiz');
    expect(names).toContain('create_document');
  });

  it('creates a free document in the course folder by default', async () => {
    const context = starterContext();
    await executeAgentTool(
      createAgentToolDefinitions(context),
      'create_document',
      {
        title: 'Spanish basics',
        prompt,
      },
    );

    expect(claimStarterCourseDocument).toHaveBeenCalledWith(
      'user-1',
      'thread-starter',
    );
    expect(enforceCallableGenerationLimits).toHaveBeenCalledWith(
      'user-1',
      'documentFromPrompt',
      undefined,
      { waiver: { reason: 'starter_course' } },
    );
    expect(enqueueGenerationJob).toHaveBeenCalledWith(
      expect.objectContaining({
        directoryId: 'course-dir',
        usageReservationId: 'reservation-free',
      }),
    );
    expect(recordStarterCourseDocument).toHaveBeenCalledWith(
      'user-1',
      'doc-starter',
    );
    expect(context.starterCourse?.documentsRemaining).toBe(1);
  });

  it('refuses the sample folder', async () => {
    await expect(
      executeAgentTool(
        createAgentToolDefinitions(starterContext()),
        'create_document',
        { prompt, directoryId: 'sample-dir' },
      ),
    ).rejects.toThrow('sample folder');
    expect(claimStarterCourseDocument).not.toHaveBeenCalled();
  });

  it('refuses a document beyond the free allowance', async () => {
    vi.mocked(claimStarterCourseDocument).mockResolvedValue({
      allowed: false,
      message: 'The starter course already has its 2 free documents.',
    });
    await expect(
      executeAgentTool(
        createAgentToolDefinitions(starterContext()),
        'create_document',
        { prompt },
      ),
    ).rejects.toThrow('2 free documents');
    expect(enforceCallableGenerationLimits).not.toHaveBeenCalled();
  });

  it('gives the slot back when the document cannot be queued', async () => {
    vi.mocked(enqueueGenerationJob).mockRejectedValue(new Error('queue down'));
    vi.mocked(DocumentCrudService.failPendingDocument).mockResolvedValue(
      undefined,
    );
    vi.mocked(releaseStarterCourseDocument).mockResolvedValue(undefined);
    await expect(
      executeAgentTool(
        createAgentToolDefinitions(starterContext()),
        'create_document',
        { prompt },
      ),
    ).rejects.toThrow('queue down');
    expect(releaseStarterCourseDocument).toHaveBeenCalledWith(
      'user-1',
      'thread-starter',
    );
    expect(recordStarterCourseDocument).not.toHaveBeenCalled();
  });

  it('waits out a short cooldown once, then retries', async () => {
    vi.mocked(enforceCallableGenerationLimits)
      .mockRejectedValueOnce(
        new HttpsError('resource-exhausted', 'Slow down', {
          retryAfterSeconds: 8,
        }),
      )
      .mockResolvedValueOnce(
        createTestUsageReservation({
          id: 'reservation-retry',
          generationKind: 'documentFromPrompt',
          credits: 0,
          includedCredits: 0,
        }),
      );
    await executeAgentTool(
      createAgentToolDefinitions(starterContext()),
      'create_document',
      { prompt },
    );
    expect(waitForCooldown).toHaveBeenCalledWith(8, undefined);
    expect(enforceCallableGenerationLimits).toHaveBeenCalledTimes(2);
    expect(enqueueGenerationJob).toHaveBeenCalledWith(
      expect.objectContaining({ usageReservationId: 'reservation-retry' }),
    );
  });

  it('records the course folder and attaches the formatting rules', async () => {
    vi.mocked(directoryService.createDirectory).mockResolvedValue({
      id: 'course-dir',
      userId: 'user-1',
      name: 'Spanish',
      parentId: null,
      path: '/Spanish',
      level: 0,
      documentCount: 0,
      childCount: 0,
      quizCount: 0,
      flashcardSetCount: 0,
      slideDeckCount: 0,
      ruleIds: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    vi.mocked(recordStarterCourseDirectory).mockResolvedValue(true);
    const context = starterContext({ directoryId: undefined });
    await executeAgentTool(
      createAgentToolDefinitions(context),
      'create_directory',
      {
        name: 'Spanish',
        parentId: 'root',
      },
    );
    expect(recordStarterCourseDirectory).toHaveBeenCalledWith(
      'user-1',
      'thread-starter',
      'course-dir',
    );
    expect(attachStarterCourseRules).toHaveBeenCalledWith(
      'user-1',
      'course-dir',
    );
    expect(context.starterCourse?.directoryId).toBe('course-dir');
  });
});

describe('createAgentToolDefinitions list_documents', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('exposes generationStatus, and generationError for failed documents', async () => {
    const where = vi.fn().mockReturnValue({
      get: vi.fn().mockResolvedValue({
        docs: [
          {
            id: 'doc-ok',
            data: () => ({
              title: 'Mitosis basics',
              directoryId: 'dir-1',
              generationStatus: 'completed',
            }),
          },
          {
            id: 'doc-failed',
            data: () => ({
              title: 'Quiz recap',
              directoryId: 'dir-1',
              generationStatus: 'failed',
              generationError: 'Empty response from MiniMax API',
            }),
          },
          {
            id: 'doc-legacy',
            data: () => ({ title: 'Old notes', directoryId: 'dir-1' }),
          },
        ],
      }),
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Firestore query mock boundary
    vi.mocked(FirestorePaths.documents).mockReturnValue({ where } as any);
    const tools = createAgentToolDefinitions(createContext());

    const listed = (await executeAgentTool(tools, 'list_documents', {
      directoryId: 'dir-1',
    })) as Array<Record<string, unknown>>;

    expect(listed[0]).toMatchObject({
      id: 'doc-ok',
      generationStatus: 'completed',
    });
    expect(listed[0]).not.toHaveProperty('generationError');
    expect(listed[1]).toMatchObject({
      id: 'doc-failed',
      generationStatus: 'failed',
      generationError: 'Empty response from MiniMax API',
    });
    expect(listed[2]).not.toHaveProperty('generationStatus');
  });
});

it('offers durable previews alongside generation in ordinary workspace chats', () => {
  const tools = createAgentToolDefinitions(
    createContext({
      libraryChanges: {
        proposalId: 'turn',
        threadId: 'chat',
        previewOnly: false,
      },
    }),
  );
  const names = tools.map(({ name }) => name);
  expect(names).toContain('propose_library_changes');
  expect(names).toContain('create_document');
  expect(names).toContain('generate_quiz');
  expect(names).toContain('get_generation_status');
  expect(names).not.toContain('propose_delete_documents');
  expect(names).not.toContain('propose_delete_directory');
});
