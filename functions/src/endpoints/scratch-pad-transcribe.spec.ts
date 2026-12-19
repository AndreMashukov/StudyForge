import { beforeEach, expect, it, vi } from 'vitest';
import { HttpsError } from 'firebase-functions/v2/https';
import {
  SCRATCH_PAD_QUESTION_CHANGED_CODE,
  SPOKEN_ANSWER_MAX_BYTES,
  SPOKEN_ANSWER_TOO_LONG_CODE,
} from '@shared-types';

const mocks = vi.hoisted(() => ({
  reserve: vi.fn(),
  transcribe: vi.fn(),
  document: vi.fn(),
  logInfo: vi.fn(),
  logError: vi.fn(),
  DocumentNotFoundError: class extends Error {},
  GeminiCallError: class extends Error {
    constructor(readonly status: number) {
      super('Gemini call failed');
    }
  },
  TranscriptionError: class extends Error {
    constructor(
      readonly reason: string,
      readonly detail?: string,
    ) {
      super(reason);
    }
  },
}));

vi.mock('firebase-functions/v2/https', async (importOriginal) => ({
  ...(await importOriginal<typeof import('firebase-functions/v2/https')>()),
  onCall: (_options: unknown, handler: unknown) => handler,
}));
vi.mock('firebase-functions/v2', () => ({
  logger: { info: mocks.logInfo, error: mocks.logError },
}));
vi.mock('@study-forge/backend-core/lib/auth', () => ({
  validateVerifiedAuth: async () => 'learner',
}));
vi.mock('@study-forge/backend-generation/generation-limits', () => ({
  withUsageReservation: async (
    userId: string,
    kind: string,
    _quantity: unknown,
    run: () => Promise<unknown>,
  ) => {
    await mocks.reserve(userId, kind);
    return run();
  },
}));
vi.mock('@study-forge/backend-documents/document-crud', () => ({
  DocumentCrudService: { getDocument: mocks.document },
  DocumentNotFoundError: mocks.DocumentNotFoundError,
}));
vi.mock('@study-forge/backend-llm/llm/gemini-transcription-client', () => ({
  transcribeSpokenAnswer: mocks.transcribe,
  TranscriptionError: mocks.TranscriptionError,
}));

vi.mock('@study-forge/backend-llm/llm/tracked-gemini-generate', () => ({
  GeminiCallError: mocks.GeminiCallError,
}));

import { transcribeScratchPadAnswer } from './scratch-pad-transcribe';

function call(data: unknown): Promise<unknown> {
  const handler: unknown = transcribeScratchPadAnswer;
  if (typeof handler !== 'function') throw new Error('Expected a handler');
  return handler({ data });
}

const audioBase64 = Buffer.from('learner voice').toString('base64');
const spoken = {
  documentId: 'cells',
  sectionIndex: 0,
  question: 'What forms a membrane?',
  mimeType: 'audio/webm',
  audioBase64,
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.document.mockResolvedValue({
    scratchPads: [
      {
        sectionIndex: 0,
        heading: 'Membranes',
        question: 'What forms a membrane?',
        answer: 'A lipid bilayer',
      },
    ],
  });
  mocks.transcribe.mockResolvedValue('Lipids.');
});

it('returns the words without sending the question or answer to the model', async () => {
  expect(await call(spoken)).toEqual({
    success: true,
    data: { text: 'Lipids.' },
  });
  expect(mocks.reserve).toHaveBeenCalledWith(
    'learner',
    'scratchPadTranscription',
  );
  expect(mocks.transcribe).toHaveBeenCalledWith({
    userId: 'learner',
    audioBase64,
    mimeType: 'audio/webm',
  });
});

it('returns empty text when no speech was heard', async () => {
  mocks.transcribe.mockResolvedValue('');
  expect(await call(spoken)).toEqual({ success: true, data: { text: '' } });
});

it.each([
  ['an unsupported format', { mimeType: 'video/mp4' }],
  ['no audio', { audioBase64: '' }],
  [
    'a recording over the size limit',
    { audioBase64: 'A'.repeat(Math.ceil(SPOKEN_ANSWER_MAX_BYTES / 3) * 4 + 4) },
  ],
])('refuses %s before reserving usage', async (_name, extra) => {
  await expect(call({ ...spoken, ...extra })).rejects.toMatchObject({
    code: 'invalid-argument',
  });
  expect(mocks.reserve).not.toHaveBeenCalled();
});

it('refuses a recording for a question that was replaced', async () => {
  await expect(
    call({ ...spoken, question: 'Old question?' }),
  ).rejects.toMatchObject({
    code: 'failed-precondition',
    details: { code: SCRATCH_PAD_QUESTION_CHANGED_CODE },
  });
  expect(mocks.reserve).not.toHaveBeenCalled();
});

it('reports a missing document or scratch pad', async () => {
  await expect(call({ ...spoken, sectionIndex: 4 })).rejects.toMatchObject({
    code: 'not-found',
  });
  mocks.document.mockRejectedValue(new mocks.DocumentNotFoundError('cells'));
  await expect(call(spoken)).rejects.toMatchObject({ code: 'not-found' });
});

it('does not send the recording anywhere when the plan excludes it', async () => {
  mocks.reserve.mockRejectedValue(
    new HttpsError('resource-exhausted', 'Not on your plan.', {
      code: 'FEATURE_DISABLED',
    }),
  );
  await expect(call(spoken)).rejects.toMatchObject({
    details: { code: 'FEATURE_DISABLED' },
  });
  expect(mocks.transcribe).not.toHaveBeenCalled();
});

it('never logs the recording or the words', async () => {
  await call(spoken);
  mocks.transcribe.mockRejectedValue(new Error('Bad reply: "Lipids."'));
  await expect(call(spoken)).rejects.toMatchObject({ code: 'unavailable' });

  const logged = JSON.stringify([
    mocks.logInfo.mock.calls,
    mocks.logError.mock.calls,
  ]);
  expect(mocks.logError).toHaveBeenCalledTimes(1);
  expect(logged).not.toContain(audioBase64);
  expect(logged).not.toContain('Lipids');
});

it('logs why writing down the answer failed', async () => {
  mocks.transcribe.mockRejectedValue(
    new mocks.TranscriptionError('unfinished', 'MAX_TOKENS'),
  );
  await expect(call(spoken)).rejects.toMatchObject({ code: 'unavailable' });
  expect(mocks.logError.mock.calls[0][1]).toMatchObject({
    userId: 'learner',
    documentId: 'cells',
    mimeType: 'audio/webm',
    reason: 'unfinished',
    detail: 'MAX_TOKENS',
  });
});

it('logs the provider’s status when the call fails', async () => {
  mocks.transcribe.mockRejectedValue(new mocks.GeminiCallError(429));
  await expect(call(spoken)).rejects.toMatchObject({ code: 'unavailable' });
  expect(mocks.logError.mock.calls[0][1]).toMatchObject({
    providerStatus: 429,
  });
});

it('tells the learner when the recording is over the limit', async () => {
  mocks.transcribe.mockRejectedValue(new mocks.TranscriptionError('too-long'));
  await expect(call(spoken)).rejects.toMatchObject({
    code: 'invalid-argument',
    details: { code: SPOKEN_ANSWER_TOO_LONG_CODE },
  });
});
