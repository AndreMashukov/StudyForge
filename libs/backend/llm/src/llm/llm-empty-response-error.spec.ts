import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { geminiGenerateMock } = vi.hoisted(() => ({ geminiGenerateMock: vi.fn() }));

vi.mock('./tracked-gemini-generate', () => ({
  trackedGeminiGenerateContent: geminiGenerateMock,
}));

import { GeminiService } from '../gemini/gemini';
import { isLlmEmptyResponseError } from './llm-empty-response-error';
import { MiniMaxProviderClient } from './minimax-provider-client';
import { OpenRouterProviderClient } from './openrouter-provider-client';
import { TogetherProviderClient } from './together-provider-client';

const fetchMock = vi.fn();
const request = {
  prompt: 'Review this quiz',
  config: { model: 'thinking-model', maxOutputTokens: 32_768 },
};
const askTogether = () =>
  new TogetherProviderClient('key', 'https://together.test/v1', 'together').generateText(request);

/** What Together streams when thinking uses the whole output budget. */
function thinkingOnlyStream(): Response {
  const chunk = { choices: [{ delta: { reasoning: 'Let me check…' }, finish_reason: 'length' }] };
  return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`);
}

function emptyMessage(): Response {
  return new Response(
    JSON.stringify({ choices: [{ finish_reason: 'length', message: { content: '' } }] }),
  );
}

async function errorOf(call: () => Promise<unknown>): Promise<unknown> {
  return call().then(
    () => undefined,
    (error: unknown) => error,
  );
}

describe('answers without text', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('GEMINI_API_KEY', 'key');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it.each([
    ['Together', thinkingOnlyStream, askTogether],
    [
      'MiniMax',
      emptyMessage,
      () =>
        new MiniMaxProviderClient('key', 'https://minimax.test/v1', '', 'minimax').generateText(
          request,
        ),
    ],
    [
      'OpenRouter',
      emptyMessage,
      () =>
        new OpenRouterProviderClient('key', 'https://openrouter.test/v1', 'openrouter').generateText(
          request,
        ),
    ],
    ['Gemini', emptyMessage, () => GeminiService.generateContent('Review this quiz')],
  ])('are recognised for %s', async (_provider, answer, ask) => {
    fetchMock.mockImplementation(async () => answer());
    geminiGenerateMock.mockResolvedValue({ text: undefined });

    const error = await errorOf(ask);

    expect(isLlmEmptyResponseError(error)).toBe(true);
    // generation-job-retry.ts treats this wording as final.
    expect(error).toMatchObject({ message: expect.stringMatching(/empty response from/i) });
  });

  it('are kept apart from refused requests', async () => {
    fetchMock.mockResolvedValue(new Response('Credit limit exceeded', { status: 402 }));

    const error = await errorOf(askTogether);

    expect(error).toMatchObject({ message: expect.stringContaining('402') });
    expect(isLlmEmptyResponseError(error)).toBe(false);
  });
});
