import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentQuestion } from '@shared-types';
import type { AgentToolOutcome } from '../runner/agent-chat-fallback';
import { DirectoryCreationQuestionRequired } from '../tools/directory-creation-question';

const plannerMock = vi.hoisted(() => vi.fn());
const executorMock = vi.hoisted(() => vi.fn());

vi.mock('./workspace-agent-planner-llm', () => ({
  callWorkspacePlannerModel: plannerMock,
}));
vi.mock('./workspace-agent-executor-llm', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./workspace-agent-executor-llm')>()),
  runWorkspaceExecutorStep: executorMock,
}));
vi.mock(
  '@study-forge/backend-core/services/langsmith-tracing',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@study-forge/backend-core/services/langsmith-tracing')
    >()),
    buildLangGraphTraceConfig: () => ({}),
    flushLangSmithTraces: async () => undefined,
  }),
);

import { WorkspaceAgentRunner } from './workspace-agent-runner';

function run(
  onQuestions: (questions: AgentQuestion[]) => void,
  objective = 'Make flashcards',
  priorToolOutcomes?: AgentToolOutcome[],
  allowDocumentCreation = true,
) {
  return WorkspaceAgentRunner.run({
    userId: 'user-1',
    studyForgeThreadId: 'thread-1',
    turnId: `turn-${Math.random().toString(36).slice(2)}`,
    systemPrompt: 'system',
    objective,
    priorToolOutcomes,
    history: [],
    tools: allowDocumentCreation
      ? [
          {
            name: 'create_document',
            description: 'Create a document',
            parameters: {},
            execute: async () => ({ id: 'doc-1' }),
          },
        ]
      : [],
    useMemoryCheckpointer: true,
    onQuestions,
  });
}

describe('WorkspaceAgentRunner clarifying questions', () => {
  beforeEach(() => {
    plannerMock.mockReset();
    executorMock.mockReset();
  });

  it('ends the turn with the lead-in reply and reports normalized questions', async () => {
    plannerMock.mockResolvedValue({
      output: {
        type: 'response',
        response: 'A quick question before I start.',
        questions: [
          {
            header: 'Folder',
            question: 'Which folder should the flashcards go in?',
            options: [
              { label: 'AWS', recommended: true },
              { label: 'GCP', recommended: true },
              'New folder',
            ],
          },
          { question: 'Dropped: one option only', options: ['Only'] },
        ],
      },
      streamedUserReply: '',
    });
    const onQuestions = vi.fn();

    const reply = await run(onQuestions);

    expect(reply).toBe('A quick question before I start.');
    expect(executorMock).not.toHaveBeenCalled();
    expect(plannerMock).toHaveBeenCalledTimes(1);
    expect(onQuestions).toHaveBeenCalledTimes(1);
    const [questions] = onQuestions.mock.calls[0] as [AgentQuestion[]];
    expect(questions).toHaveLength(1);
    expect(questions[0]).toMatchObject({
      id: 'q1',
      header: 'Folder',
      allowOther: true,
      options: [
        { label: 'AWS', recommended: true },
        { label: 'GCP' },
        { label: 'New folder' },
      ],
    });
  });

  it('asks before creating when a create-document request is ambiguous', async () => {
    plannerMock.mockResolvedValue({
      output: {
        type: 'response',
        response: 'Before I write it, one question.',
        questions: [
          {
            question: 'Which topic should the document cover?',
            options: [
              { label: 'Photosynthesis', recommended: true },
              'Cell division',
            ],
          },
        ],
      },
      streamedUserReply: '',
    });
    const onQuestions = vi.fn();

    const reply = await run(
      onQuestions,
      'Create a new document for my biology folder',
    );

    expect(reply).toBe('Before I write it, one question.');
    expect(plannerMock).toHaveBeenCalledTimes(1);
    expect(executorMock).not.toHaveBeenCalled();
    const [questions] = onQuestions.mock.calls[0] as [AgentQuestion[]];
    expect(questions.map((question) => question.question)).toEqual([
      'Which topic should the document cover?',
    ]);
  });

  it('ends the turn when the directory tool requires a destination choice', async () => {
    plannerMock.mockResolvedValueOnce({
      output: {
        type: 'plan',
        steps: ['Create a top-level course folder', 'Create the two documents'],
      },
      streamedUserReply: '',
    });
    const required = new DirectoryCreationQuestionRequired('Course', '/Part3');
    executorMock.mockResolvedValueOnce({
      text: required.message,
      question: required.question,
      toolOutcomes: [],
    });
    const onQuestions = vi.fn();

    await expect(
      run(onQuestions, 'Create a course in a separate directory with two docs'),
    ).resolves.toBe(required.message);
    expect(onQuestions).toHaveBeenCalledWith([required.question]);
    expect(plannerMock).toHaveBeenCalledTimes(1);
    expect(executorMock).toHaveBeenCalledTimes(1);
  });

  it('still forces create_document when a create request replies without questions', async () => {
    plannerMock.mockResolvedValueOnce({
      output: { type: 'response', response: 'Your document is ready.' },
      streamedUserReply: '',
    });
    plannerMock.mockResolvedValue({
      output: { type: 'response', response: 'Done.' },
      streamedUserReply: '',
    });
    executorMock.mockResolvedValue({ text: 'no tool ran', toolOutcomes: [] });
    const onQuestions = vi.fn();

    const reply = await run(
      onQuestions,
      'Create a new document for my biology folder',
    );

    expect(executorMock).toHaveBeenCalledTimes(1);
    expect(reply).toContain('I couldn’t start generating the document.');
    expect(onQuestions).not.toHaveBeenCalled();
  });

  it('does not force document creation when the tool is unavailable', async () => {
    plannerMock.mockResolvedValue({
      output: { type: 'response', response: 'Review the proposed changes.' },
      streamedUserReply: '',
    });

    await expect(
      run(
        vi.fn(),
        'Create a new document for my biology folder',
        undefined,
        false,
      ),
    ).resolves.toBe('Review the proposed changes.');
    expect(executorMock).not.toHaveBeenCalled();
  });

  it('continues after a folder-only step and one partial submission', async () => {
    const objective =
      'Make a LangSmith course in a nested folder (create 3 docs).';
    const prematureReply = {
      output: { type: 'response', response: 'The course is ready.' },
      streamedUserReply: '',
    };
    plannerMock
      .mockResolvedValueOnce(prematureReply)
      .mockResolvedValueOnce(prematureReply)
      .mockResolvedValueOnce(prematureReply)
      .mockResolvedValueOnce({
        output: {
          type: 'response',
          response: 'I started generating all three lessons.',
        },
        streamedUserReply: '',
      });
    executorMock
      .mockResolvedValueOnce({
        text: 'Created the folder.',
        toolOutcomes: [
          {
            name: 'create_directory',
            ok: true,
            result: { id: 'course-folder' },
          },
          { name: 'search_rule_blueprints', ok: true, result: [] },
        ],
      })
      .mockResolvedValueOnce({
        text: 'Submitted one lesson.',
        toolOutcomes: [
          {
            name: 'create_document',
            ok: true,
            result: { documentId: 'lesson-1' },
          },
        ],
      })
      .mockResolvedValueOnce({
        text: 'Submitted the last two lessons.',
        toolOutcomes: [
          {
            name: 'create_document',
            ok: true,
            result: { documentId: 'lesson-2' },
          },
          {
            name: 'create_document',
            ok: true,
            result: { documentId: 'lesson-3' },
          },
        ],
      });

    await expect(run(vi.fn(), objective)).resolves.toBe(
      'I started generating all three lessons.',
    );
    expect(executorMock).toHaveBeenCalledTimes(3);
    expect(executorMock).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        step: expect.stringContaining('Reuse the folder in verified results.'),
        pastSteps: expect.arrayContaining([
          expect.objectContaining({
            result: expect.stringContaining('course-folder'),
          }),
        ]),
      }),
    );
    expect(executorMock).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        step: expect.stringContaining(
          'Submit 2 remaining distinct document(s).',
        ),
      }),
    );
  });

  it('reports the accepted count when recovery stops making progress', async () => {
    const objective = 'Create three documents.';
    plannerMock.mockResolvedValue({
      output: {
        type: 'response',
        response: 'I will create the lessons.<tool_call>create_document(...)',
      },
      streamedUserReply: '',
    });
    executorMock.mockResolvedValue({
      text: 'No new submissions.',
      toolOutcomes: [],
    });
    const reply = await run(vi.fn(), objective, [
      { name: 'create_directory', ok: true, result: { id: 'course-folder' } },
      { name: 'create_document', ok: true, result: { id: 'lesson-1' } },
    ]);

    expect(executorMock).toHaveBeenCalledTimes(1);
    expect(executorMock).toHaveBeenCalledWith(
      expect.objectContaining({
        step: expect.stringContaining(
          'Submit 2 remaining distinct document(s).',
        ),
        pastSteps: expect.arrayContaining([
          expect.objectContaining({
            result: expect.stringContaining('course-folder'),
          }),
        ]),
      }),
    );
    expect(reply).toContain('I started generating 1 of 3 requested documents.');
    expect(reply).not.toContain('<tool_call>');
  });

  it('does not report questions for a plain reply', async () => {
    plannerMock.mockResolvedValue({
      output: { type: 'response', response: 'Hello!' },
      streamedUserReply: '',
    });
    const onQuestions = vi.fn();

    await expect(run(onQuestions)).resolves.toBe('Hello!');
    expect(onQuestions).not.toHaveBeenCalled();
  });
});

it('refreshes generation status before composing a reply, overriding pending submission evidence', async () => {
  plannerMock.mockReset();
  plannerMock.mockResolvedValue({
    output: { type: 'response', response: 'The document completed.' },
    streamedUserReply: '',
  });
  const statusRead = vi.fn(async () => [
    { id: 'doc-1', itemType: 'document', generationStatus: 'completed' },
  ]);
  await WorkspaceAgentRunner.run({
    userId: 'user-1',
    studyForgeThreadId: 'thread-1',
    turnId: 'fresh-status-test',
    systemPrompt: 'system',
    objective: 'Check progress',
    history: [],
    useMemoryCheckpointer: true,
    priorToolOutcomes: [
      {
        name: 'create_document',
        ok: true,
        result: { id: 'doc-1', generationStatus: 'pending' },
      },
    ],
    tools: [
      {
        name: 'get_generation_status',
        description: 'Current status',
        parameters: {},
        execute: statusRead,
      },
    ],
  });
  expect(statusRead).toHaveBeenCalledWith({
    items: [{ id: 'doc-1', itemType: 'document' }],
  });
  expect(plannerMock.mock.calls.at(-1)?.[0].userMessage).toContain(
    '"generationStatus":"completed"',
  );
});

it.each([
  ['generate_quiz', { quizId: 'quiz-1' }, { id: 'quiz-1', itemType: 'quiz' }],
  [
    'generate_flashcards',
    { flashcardSetId: 'set-1' },
    { id: 'set-1', itemType: 'flashcard' },
  ],
])('refreshes the status of %s results', async (name, result, item) => {
  plannerMock.mockReset();
  plannerMock.mockResolvedValue({
    output: { type: 'response', response: 'Checked.' },
    streamedUserReply: '',
  });
  const statusRead = vi.fn(async () => []);
  await WorkspaceAgentRunner.run({
    userId: 'user-1',
    studyForgeThreadId: 'thread-1',
    turnId: `fresh-status-${name}`,
    systemPrompt: 'system',
    objective: 'Check progress',
    history: [],
    useMemoryCheckpointer: true,
    priorToolOutcomes: [{ name, ok: true, result }],
    tools: [
      {
        name: 'get_generation_status',
        description: 'Current status',
        parameters: {},
        execute: statusRead,
      },
    ],
  });
  expect(statusRead).toHaveBeenCalledWith({ items: [item] });
});
