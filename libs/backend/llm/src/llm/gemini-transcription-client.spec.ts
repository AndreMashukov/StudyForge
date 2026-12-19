import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  generate: vi.fn(),
  resolve: vi.fn(),
  countTokens: vi.fn(),
}));

vi.mock('@google/genai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@google/genai')>()),
  GoogleGenAI: class {
    models = { countTokens: mocks.countTokens };
  },
}));

vi.mock('./tracked-gemini-generate', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./tracked-gemini-generate')>()),
  trackedGeminiTranscribe: mocks.generate,
}));
vi.mock('./llm-generation-route-resolver', () => ({
  LlmGenerationRouteResolver: { resolve: mocks.resolve },
}));

import { transcribeSpokenAnswer } from './gemini-transcription-client';

const params = {
  userId: 'learner',
  audioBase64: 'Vk9JQ0U=',
  mimeType: 'audio/m4a' as const,
};

function reply(body: unknown, finishReason = 'STOP') {
  return { text: JSON.stringify(body), candidates: [{ finishReason }] };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.countTokens.mockResolvedValue({ totalTokens: 200 });
  mocks.resolve.mockResolvedValue({
    route: {
      providerType: 'gemini',
      connectionId: 'gemini-primary',
      model: 'gemini-3.5-flash-lite',
    },
    providerApiKey: 'key',
  });
});

it('returns the tidied words and tracks the call as transcription', async () => {
  mocks.generate.mockResolvedValue(
    reply({
      speech: true,
      language: 'en',
      verbatim: 'um lipids',
      text: ' Lipids. ',
    }),
  );
  expect(await transcribeSpokenAnswer(params)).toBe('Lipids.');
  expect(mocks.generate.mock.calls[0][1].contents[0].parts).toEqual([
    { inlineData: { mimeType: 'audio/m4a', data: 'Vk9JQ0U=' } },
  ]);
  expect(mocks.generate.mock.calls[0][2]).toMatchObject({
    connectionId: 'gemini-primary',
    modality: 'transcription',
  });
});

it('falls back to the raw words when the tidied text is empty', async () => {
  mocks.generate.mockResolvedValue(
    reply({ speech: true, language: 'en', verbatim: 'um lipids', text: '' }),
  );
  expect(await transcribeSpokenAnswer(params)).toBe('um lipids');
});

it('returns an empty string for silence', async () => {
  mocks.generate.mockResolvedValue(
    reply({ speech: false, language: '', verbatim: '', text: '' }),
  );
  expect(await transcribeSpokenAnswer(params)).toBe('');
});

it('refuses an answer that was cut short', async () => {
  mocks.generate.mockResolvedValue(
    reply(
      { speech: true, language: 'en', verbatim: 'a', text: 'a' },
      'MAX_TOKENS',
    ),
  );
  await expect(transcribeSpokenAnswer(params)).rejects.toMatchObject({
    reason: 'unfinished',
    detail: 'MAX_TOKENS',
  });
});

it('does not quote a reply it cannot read', async () => {
  mocks.generate.mockResolvedValue({
    text: 'um lipids',
    candidates: [{ finishReason: 'STOP' }],
  });
  const error: unknown = await transcribeSpokenAnswer(params).catch(
    (caught: unknown) => caught,
  );
  expect(error).toMatchObject({ reason: 'invalid-reply' });
  expect(String(error)).not.toContain('lipids');
});

it('refuses a route on another provider', async () => {
  mocks.resolve.mockResolvedValue({
    route: { providerType: 'together', connectionId: 'x', model: 'y' },
    providerApiKey: 'key',
  });
  await expect(transcribeSpokenAnswer(params)).rejects.toMatchObject({
    reason: 'wrong-provider',
  });
  expect(mocks.generate).not.toHaveBeenCalled();
});

it('accepts a full two minutes but refuses a longer recording unheard', async () => {
  mocks.generate.mockResolvedValue(
    reply({
      speech: true,
      language: 'en',
      verbatim: 'lipids',
      text: 'Lipids.',
    }),
  );
  mocks.countTokens.mockResolvedValue({ totalTokens: 120 * 32 + 6 });
  expect(await transcribeSpokenAnswer(params)).toBe('Lipids.');
  mocks.generate.mockClear();

  mocks.countTokens.mockResolvedValue({ totalTokens: 600 * 32 });
  await expect(transcribeSpokenAnswer(params)).rejects.toMatchObject({
    reason: 'too-long',
  });
  expect(mocks.generate).not.toHaveBeenCalled();
});

it('does not send a recording it could not measure', async () => {
  mocks.countTokens.mockResolvedValue({});
  await expect(transcribeSpokenAnswer(params)).rejects.toMatchObject({
    reason: 'unmeasured',
  });
  mocks.countTokens.mockRejectedValue(new Error('VOICE'));
  const error: unknown = await transcribeSpokenAnswer(params).catch(
    (caught: unknown) => caught,
  );
  expect(String(error)).toBe('GeminiCallError: Gemini call failed: Error');
  expect(mocks.generate).not.toHaveBeenCalled();
});

it('ignores words the model made up for a recording without speech', async () => {
  mocks.generate.mockResolvedValue(
    reply({
      speech: false,
      language: 'en',
      verbatim: 'The answer is two.',
      text: 'The answer is two.',
    }),
  );
  expect(await transcribeSpokenAnswer(params)).toBe('');
});
