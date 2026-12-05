import { describe, expect, it } from 'vitest';
import {
  agentPlanOutputSchema,
  buildGroundedCreateReply,
  buildGroundedToolReply,
  buildPlannerUserMessage,
  composeExecutorStepResult,
  formatConversationHistory,
  countDocumentSubmissions,
  getRequestedDocumentCount,
  isCreateDocumentObjective,
  parseAgentPlanOutput,
} from './agent-plan-execute-helpers';

describe('parseAgentPlanOutput', () => {
  it('parses a plan response', () => {
    const parsed = parseAgentPlanOutput(
      '{"type":"plan","steps":["List directories","Create folder"]}',
    );

    expect(parsed).toEqual({
      type: 'plan',
      steps: ['List directories', 'Create folder'],
    });
  });

  it('parses a direct response', () => {
    const parsed = parseAgentPlanOutput(
      '{"type":"response","response":"Hello! How can I help?"}',
    );

    expect(parsed).toEqual({
      type: 'response',
      response: 'Hello! How can I help?',
    });
  });

  it('accepts fenced JSON', () => {
    const parsed = parseAgentPlanOutput(
      '```json\n{"type":"response","response":"Done"}\n```',
    );

    expect(parsed).toEqual({
      type: 'response',
      response: 'Done',
    });
  });

  it('keeps clarifying questions on a response', () => {
    const parsed = parseAgentPlanOutput(
      JSON.stringify({
        type: 'response',
        response: 'Quick question first.',
        questions: [
          {
            question: 'Which folder?',
            options: [{ label: 'AWS', recommended: true }, { label: 'GCP' }],
          },
        ],
      }),
    );

    expect(parsed?.type).toBe('response');
    expect(
      parsed?.type === 'response' ? parsed.questions : undefined,
    ).toHaveLength(1);
  });

  it('returns null for invalid payloads', () => {
    expect(parseAgentPlanOutput('not json')).toBeNull();
    expect(parseAgentPlanOutput('{"type":"plan","steps":[]}')).toBeNull();
  });
});

describe('agentPlanOutputSchema', () => {
  it('rejects more than eight steps', () => {
    const result = agentPlanOutputSchema.safeParse({
      type: 'plan',
      steps: Array.from({ length: 9 }, (_, index) => `Step ${index + 1}`),
    });

    expect(result.success).toBe(false);
  });
});

describe('create_document grounding', () => {
  const createObjective =
    'can you create a new doc using Mermaid Diagrams rules add poetic summary too';

  it('still treats an explicit create-doc request as a create objective', () => {
    expect(isCreateDocumentObjective(createObjective)).toBe(true);
  });

  it('requires a document submission for an explicit regeneration request', () => {
    expect(
      getRequestedDocumentCount(
        'Regenerate this doc to follow rule (annotation format is wrong)',
      ),
    ).toBe(1);
    expect(getRequestedDocumentCount('Regenerate document "93"')).toBe(1);
    expect(getRequestedDocumentCount('Explain how to regenerate a quiz')).toBe(
      0,
    );
    expect(
      getRequestedDocumentCount(
        'Do not create anything; suggest a plan to regenerate this doc',
      ),
    ).toBe(0);
  });

  it('ignores non-document and negated regeneration requests', () => {
    for (const objective of [
      'Regenerate 5 quizzes for this folder',
      "Regenerate this doc's flashcards",
      "Don't regenerate this doc, just explain the annotations",
      'Do not regenerate the document',
    ]) {
      expect(getRequestedDocumentCount(objective)).toBe(0);
    }
    expect(getRequestedDocumentCount('Regenerate these documents')).toBe(1);
  });

  it('keeps raw read output out of the user-facing reply', () => {
    const reply = buildGroundedToolReply([
      {
        name: 'get_document_content',
        ok: true,
        result: { id: '92', content: '<p>secret body</p>' },
      },
    ]);
    expect(reply).toContain('id=92');
    expect(reply).not.toContain('secret body');
  });

  it('caps read evidence across past steps, keeping the newest', () => {
    const pastSteps = ['a', 'b', 'c', 'd', 'e'].map((letter) => ({
      step: `Read ${letter}`,
      result: composeExecutorStepResult(`notes-${letter}`, [
        {
          name: 'get_document_content',
          ok: true,
          result: { content: letter.repeat(30_000) },
        },
      ]),
    }));
    const message = buildPlannerUserMessage({ objective: 'x', pastSteps });
    expect(message.length).toBeLessThan(65_000);
    expect(message).toContain('e'.repeat(1_000));
    expect(message).not.toContain('a'.repeat(1_000));
    expect(message).toContain('notes-a');
  });

  it('carries exact reference annotations and prompt requirements into the next step', () => {
    const result = composeExecutorStepResult('Compared documents.', [
      {
        name: 'get_document_content',
        ok: true,
        result: {
          id: '92',
          title: '92',
          content: '[了解] (liǎo jiě, understand)',
        },
      },
      {
        name: 'list_rules',
        ok: true,
        result: [{ id: 'rule', content: 'Use [Chinese] (Pinyin, English)' }],
      },
    ]);
    const next = buildPlannerUserMessage({
      objective: 'Regenerate doc 93',
      pastSteps: [{ step: 'Read reference', result }],
    });
    expect(next).toContain('[了解] (liǎo jiě, understand)');
    expect(next).toContain('Use [Chinese] (Pinyin, English)');
  });

  it('bounds read evidence and marks the missing portion', () => {
    const result = composeExecutorStepResult('', [
      {
        name: 'get_document_content',
        ok: true,
        result: { content: 'x'.repeat(30_000) },
      },
    ]);
    expect(result.length).toBeLessThan(21_000);
    expect(result).toContain(
      '[truncated read evidence; do not assume omitted content]',
    );
  });

  it('uses the explicit document count in the course request', () => {
    expect(
      getRequestedDocumentCount(
        'Based on this document, create a LangSmith course in a nested folder (create 3 docs).',
      ),
    ).toBe(3);
    expect(getRequestedDocumentCount('Create three new documents.')).toBe(3);
    expect(getRequestedDocumentCount(createObjective)).toBe(1);
  });

  it('does not treat a propose-first study plan as a create-document request', () => {
    const studyPlanObjective =
      'In this dir I want you to create a study plan for learning Python - intermediate level (I already know the basics), each doc should contain explanation of several not trivial subjects with, code snippets, mermaid diagrams and table with comparison between javascript and python (modern python), you can attach existing rules to the dir (or create new rules if needed), so first before start suggest a study plan so that I can validate it';

    expect(getRequestedDocumentCount(studyPlanObjective)).toBe(0);
  });

  it('does not force create when the user asks to validate a plan first', () => {
    const proposeThenCreate =
      'create documents for an intermediate Python course, but first suggest a study plan so I can validate it';

    expect(getRequestedDocumentCount(proposeThenCreate)).toBe(0);
  });

  it('counts unique accepted document IDs only', () => {
    expect(
      countDocumentSubmissions([
        { name: 'create_document', ok: true, result: { id: 'lesson-1' } },
        {
          name: 'create_document',
          ok: true,
          result: { documentId: 'lesson-1' },
        },
        {
          name: 'create_document',
          ok: true,
          result: { documentId: 'lesson-2' },
        },
        { name: 'create_document', ok: false, error: 'Could not enqueue' },
        { name: 'create_document', ok: true, result: 'Your document is ready' },
        { name: 'list_documents', ok: true, result: { id: 'existing-doc' } },
        { name: 'create_directory', ok: true, result: { id: 'course-folder' } },
      ]),
    ).toBe(2);
  });

  it('builds a grounded reply from the real create_document id', () => {
    expect(
      buildGroundedCreateReply([
        {
          name: 'create_document',
          ok: true,
          result: {
            id: 'faEQ0X2oh8iJBZqF3i5v',
            title: 'LangGraph Recap — Knowledge Gap Analysis (2026-08-12)',
          },
        },
      ]),
    ).toBe(
      'Started generating document "LangGraph Recap — Knowledge Gap Analysis (2026-08-12)".\nID: faEQ0X2oh8iJBZqF3i5v',
    );
    expect(buildGroundedCreateReply([])).toBeNull();
  });

  it('lists verified tool ids separately from unverified executor notes', () => {
    const text = composeExecutorStepResult('Created K7p3X9mNqR2vY8wZ4jL5', [
      {
        name: 'list_documents',
        ok: true,
        result: [
          { id: 'drBg2dRZYhMUrdHtmFEo', title: 'LangGraph Recap' },
          { id: 'Pa5oXQQGD76JnHi8w7cA', title: 'LangGraph Recap Quiz' },
        ],
      },
    ]);

    expect(text).toContain('id=drBg2dRZYhMUrdHtmFEo');
    expect(text).toContain('id=Pa5oXQQGD76JnHi8w7cA');
    expect(text).toContain('Executor notes (unverified');
    expect(text).toContain('Created K7p3X9mNqR2vY8wZ4jL5');
  });
});

describe('buildGroundedToolReply', () => {
  it('returns null when no tool succeeded', () => {
    expect(
      buildGroundedToolReply([
        { name: 'list_directories', ok: false, error: 'denied' },
      ]),
    ).toBeNull();
  });

  it('lists successful tool results instead of an empty fallback', () => {
    const reply = buildGroundedToolReply([
      {
        name: 'list_directories',
        ok: true,
        result: [
          {
            id: 'xcjt24QmCZ0pjyxC2mp6',
            name: 'Study Materials',
            path: '/Study Materials',
          },
        ],
      },
      {
        name: 'list_documents',
        ok: true,
        result: [
          {
            id: 'quT7KxKa6JQofxJN4XAc',
            title: 'A Comprehensive Guide to Machine Learning',
          },
        ],
      },
    ]);

    expect(reply).toContain('tools returned before the turn ended');
    expect(reply).toContain('list_directories');
    expect(reply).toContain('id=xcjt24QmCZ0pjyxC2mp6');
    expect(reply).toContain('list_documents');
    expect(reply).toContain('id=quT7KxKa6JQofxJN4XAc');
  });
});

describe('planner conversation history', () => {
  it('omits the recent conversation section when history is empty', () => {
    const message = buildPlannerUserMessage({
      objective: 'try to regenerate',
      history: [],
      pastSteps: [],
    });

    expect(message).not.toContain('Recent conversation:');
    expect(message).toContain('Objective:\ntry to regenerate');
  });

  it('includes prior turns so follow-ups can resolve the last document', () => {
    const history = [
      {
        role: 'user' as const,
        content:
          'create a new doc using Mermaid Diagrams rules add poetic summary too',
      },
      {
        role: 'assistant' as const,
        content:
          'Started generating document "Knowledge Gaps Recap".\n\n[Executed actions]\n- create_document id=HBETddUOzkX4G2ILTCGD Started document generation for "Knowledge Gaps Recap"',
      },
    ];

    expect(formatConversationHistory(history)).toContain(
      'id=HBETddUOzkX4G2ILTCGD',
    );

    const message = buildPlannerUserMessage({
      objective: 'try to regenerate',
      history,
      pastSteps: [],
    });

    expect(message).toContain('Recent conversation:');
    expect(message).toContain('Knowledge Gaps Recap');
    expect(message).toContain('id=HBETddUOzkX4G2ILTCGD');
    expect(message).toContain('Objective:\ntry to regenerate');
  });

  it('forces a final response instead of another plan', () => {
    const message = buildPlannerUserMessage({
      objective: 'List all my directories and documents',
      pastSteps: [{ step: 'List directories', result: '12 items' }],
      remainingPlan: ['List more documents'],
      forceFinalResponse: true,
    });

    expect(message).toContain('You MUST return type=response now');
    expect(message).not.toContain(
      'Decide whether to return the final user-facing response',
    );
  });
});

it('keeps generation status and validation failures in planner evidence', () => {
  const result = composeExecutorStepResult('Still waiting', [
    {
      name: 'list_documents',
      ok: true,
      result: [
        {
          id: 'failed-doc',
          title: 'Vector addition',
          generationStatus: 'failed',
          generationError: 'Inline styles forbidden',
          jobId: 'job',
        },
      ],
    },
  ]);
  expect(result).toContain('generationStatus=failed');
  expect(result).toContain('generationError=Inline styles forbidden');
  expect(result).toContain('jobId=job');
});
