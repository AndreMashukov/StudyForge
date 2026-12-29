import { beforeEach, expect, it, vi } from 'vitest';
import {
  evaluateScratchPadAnswerResponseSchema,
  SCRATCH_PAD_QUESTION_CHANGED_CODE,
} from '@shared-types';

const mocks = vi.hoisted(() => ({
  charge: vi.fn(),
  evaluate: vi.fn(),
  save: vi.fn(),
  document: vi.fn(),
}));

vi.mock('firebase-functions/v2/https', async (importOriginal) => ({
  ...(await importOriginal<typeof import('firebase-functions/v2/https')>()),
  onCall: (_options: unknown, handler: unknown) => handler,
}));
vi.mock('@study-forge/backend-core/lib/auth', () => ({
  validateVerifiedAuth: async () => 'learner',
}));
vi.mock('@study-forge/backend-generation/generation-limits', () => ({
  withUsageReservation: (
    _userId: string,
    _kind: string,
    _options: unknown,
    run: () => Promise<unknown>,
  ) => {
    mocks.charge();
    return run();
  },
}));
vi.mock('@study-forge/backend-documents/document-crud', () => ({
  DocumentCrudService: {
    getDocument: mocks.document,
    getDocumentWithContent: mocks.document,
  },
}));
vi.mock('@study-forge/backend-documents/scratch-pad', () => ({
  evaluateScratchPadAnswer: mocks.evaluate,
}));
vi.mock('@study-forge/backend-documents/scratch-pad/scratch-pad-notes', () => ({
  saveScratchPadAttempt: mocks.save,
}));
vi.mock('@study-forge/backend-documents/document-html/html-utils', () => ({
  extractBodyHtml: (html: string) => html,
}));
vi.mock('@study-forge/backend-directories/rule-resolution', () => ({
  resolveEffectiveRules: vi.fn(),
}));

import { evaluateScratchPadAnswerCallable } from './scratch-pad-evaluate';
import { saveScratchPadAnswer } from './scratch-pad-save';

function call(endpoint: unknown, data: unknown): Promise<unknown> {
  if (typeof endpoint !== 'function') throw new Error('Expected a handler');
  return endpoint({ data });
}

const answer = { documentId: 'cells', sectionIndex: 0, userAnswer: 'Lipids' };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.document.mockResolvedValue({
    contentFormat: 'html',
    content: '<h2>Membranes</h2><p>Lipid bilayer.</p>',
    scratchPads: [
      {
        sectionIndex: 0,
        heading: 'Membranes',
        question: 'Current question?',
        answer: 'Lipids',
      },
    ],
  });
  mocks.evaluate.mockResolvedValue({ score: 7, hint: 'Say more' });
  mocks.save.mockResolvedValue('note-1');
});

it('refuses an answer to a replaced question before grading or charging', async () => {
  await expect(
    call(evaluateScratchPadAnswerCallable, {
      ...answer,
      question: 'Old question?',
    }),
  ).rejects.toMatchObject({
    code: 'failed-precondition',
    details: { code: SCRATCH_PAD_QUESTION_CHANGED_CODE },
  });
  expect(mocks.charge).not.toHaveBeenCalled();
  expect(mocks.evaluate).not.toHaveBeenCalled();
  expect(mocks.save).not.toHaveBeenCalled();
});

it.each([{ question: 'Current question?' }, {}])(
  'grades and saves a current answer, including from older apps (%o)',
  async (extra) => {
    expect(
      await call(evaluateScratchPadAnswerCallable, { ...answer, ...extra }),
    ).toMatchObject({
      data: { score: 7, note: { status: 'saved', noteId: 'note-1' } },
    });
    expect(mocks.charge).toHaveBeenCalledTimes(1);
  },
);

it('reports a failed save, and retrying it neither grades nor charges', async () => {
  mocks.save.mockRejectedValueOnce(new Error('Firestore unavailable'));
  const response = evaluateScratchPadAnswerResponseSchema.parse(
    await call(evaluateScratchPadAnswerCallable, answer),
  );
  const { note } = response.data;
  if (note?.status !== 'failed') throw new Error('Expected a failed save');
  expect(note.attempt).toMatchObject({
    question: 'Current question?',
    answer: 'Lipids',
    score: 7,
    hint: 'Say more',
  });

  // The question may be replaced before the learner retries.
  mocks.document.mockResolvedValue({
    scratchPads: [{ sectionIndex: 0, heading: 'Membranes', question: 'New?' }],
  });
  expect(
    await call(saveScratchPadAnswer, {
      documentId: 'cells',
      sectionIndex: 0,
      attempt: note.attempt,
    }),
  ).toEqual({ success: true, data: { noteId: 'note-1' } });
  expect(mocks.save).toHaveBeenLastCalledWith(
    expect.objectContaining({ heading: 'Membranes', attempt: note.attempt }),
  );
  expect(mocks.charge).toHaveBeenCalledTimes(1);
  expect(mocks.evaluate).toHaveBeenCalledTimes(1);
});

it('rejects a malformed retry', async () => {
  await expect(
    call(saveScratchPadAnswer, { documentId: 'cells', sectionIndex: 0 }),
  ).rejects.toMatchObject({ code: 'invalid-argument' });
  expect(mocks.save).not.toHaveBeenCalled();
});
