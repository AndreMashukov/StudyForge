import { describe, expect, it } from 'vitest';
import type { IAgentThreadMessage } from '@shared-types';
import {
  resolveDocumentCreationRetry,
  withExecutedActionContext,
} from './agent-history';

describe('withExecutedActionContext', () => {
  it('returns the reply unchanged when no actions ran', () => {
    expect(withExecutedActionContext('Started generating.')).toBe(
      'Started generating.',
    );
    expect(withExecutedActionContext('Started generating.', [])).toBe(
      'Started generating.',
    );
  });

  it('appends document ids from executed actions for later turns', () => {
    expect(
      withExecutedActionContext(
        'Started generating document "Knowledge Gaps Recap".',
        [
          {
            kind: 'create_document',
            summary: 'Started document generation for "Knowledge Gaps Recap"',
            entityId: 'HBETddUOzkX4G2ILTCGD',
            jobId: 'job-1',
          },
        ],
      ),
    ).toBe(
      [
        'Started generating document "Knowledge Gaps Recap".',
        '',
        '[Executed actions]',
        '- create_document id=HBETddUOzkX4G2ILTCGD jobId=job-1 Started document generation for "Knowledge Gaps Recap"',
      ].join('\n'),
    );
  });
});

function message(
  input: Pick<IAgentThreadMessage, 'role' | 'content' | 'turnId'> &
    Partial<IAgentThreadMessage>,
): IAgentThreadMessage {
  return {
    id: `${input.turnId}-${input.role}`,
    threadId: 'thread-1',
    createdAt: '2026-12-02T07:30:00.000Z',
    ...input,
  };
}

describe('resolveDocumentCreationRetry', () => {
  const request = message({
    role: 'user',
    turnId: 'original',
    content: 'Based on this doc, create a LangSmith course (create 3 docs).',
    promptContext: { type: 'document', documentId: 'assessment' },
  });
  const folder = {
    kind: 'create_directory',
    entityId: 'course-folder',
    summary: 'Created the course folder',
  } as const;
  const folderOnly = message({
    role: 'assistant',
    turnId: 'original',
    content: 'Please try again.',
    turnStatus: 'completed',
    executedActions: [folder],
  });

  it('recovers the source and folder from a legacy turn that ended with only a folder', () => {
    expect(
      resolveDocumentCreationRetry('Please try again.', [request, folderOnly]),
    ).toEqual({
      originalRequest: request,
      priorOutcomes: [
        {
          name: 'create_directory',
          ok: true,
          result: { id: 'course-folder', summary: folder.summary },
        },
      ],
    });
  });

  it('counts accepted ids across retries and leaves a fulfilled request alone', () => {
    const retry = message({
      role: 'user',
      turnId: 'retry',
      content: 'Try again.',
    });
    const actions = ['lesson-1', 'lesson-2', 'lesson-3'].map((id) => ({
      kind: 'create_document' as const,
      entityId: id,
      summary: 'Started generating a lesson',
    }));
    const reply = message({
      role: 'assistant',
      turnId: 'retry',
      content: 'Here is what I submitted.',
    });

    expect(
      resolveDocumentCreationRetry('Retry', [
        request,
        folderOnly,
        retry,
        {
          ...reply,
          executedActions: actions.slice(0, 2),
        },
      ])?.priorOutcomes,
    ).toHaveLength(3);
    expect(
      resolveDocumentCreationRetry('Retry', [
        request,
        folderOnly,
        retry,
        {
          ...reply,
          executedActions: actions,
        },
      ]),
    ).toBeUndefined();
  });
});
