import type { IGenerationRoute, LlmProviderKind } from '@shared-types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('./model-settings', () => ({
  DEFAULT_MINIMAX_BASE_URL: 'https://minimax.test/v1',
  DEFAULT_MINIMAX_IMAGE_URL: 'https://minimax.test/v1/image_generation',
  DEFAULT_OPENROUTER_BASE_URL: 'https://openrouter.test/api/v1',
  DEFAULT_TOGETHER_BASE_URL: 'https://together.test/v1',
}));

import { sendRouteProbe, type IRouteProbeInput } from './llm-route-probe';

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function probe(
  kind: IRouteProbeInput['kind'],
  providerKind: LlmProviderKind,
  route: Partial<IGenerationRoute> = {},
) {
  return sendRouteProbe({
    kind,
    providerKind,
    providerLabel: providerKind,
    route: {
      connectionId: 'connection',
      model: 'vendor/model',
      modality: 'text',
      workflow: 'direct',
      ...route,
    },
    target: { apiKey: 'secret-key' },
  });
}

function reply(body: unknown, status = 200) {
  fetchMock.mockResolvedValueOnce(
    new Response(typeof body === 'string' ? body : JSON.stringify(body), {
      status,
    }),
  );
}

function sent(call = 0): { url: string; body: Record<string, unknown> } {
  const [url, init] = fetchMock.mock.calls[call];
  return { url: String(url), body: JSON.parse(String(init?.body)) };
}

const CHAT_OK = { choices: [{ message: { content: 'OK' } }] };

describe('sendRouteProbe', () => {
  it('sends the production sequence quiz settings to OpenRouter', async () => {
    reply(CHAT_OK);
    await probe('sequenceQuiz', 'openrouter');

    const { url, body } = sent();
    expect(url).toBe('https://openrouter.test/api/v1/chat/completions');
    expect(body).toMatchObject({
      model: 'vendor/model',
      temperature: 0.4,
      top_p: 0.95,
      max_tokens: 32_768,
      reasoning: { enabled: false },
    });
  });

  it('reports why OpenRouter refused the model', async () => {
    reply(
      { error: { message: 'All providers have been ignored.', code: 404 } },
      404,
    );
    await expect(probe('sequenceQuiz', 'openrouter')).rejects.toThrow(
      'openrouter 404: All providers have been ignored.',
    );
  });

  it('fails on an error sent with status 200', async () => {
    reply({ base_resp: { status_code: 1008, status_msg: 'no balance' } });
    await expect(probe('quiz', 'minimax')).rejects.toThrow('no balance');
  });

  it('fails when the model sends back no text', async () => {
    reply({ choices: [{ message: { content: '' } }] });
    await expect(probe('quiz', 'openrouter')).rejects.toThrow('no text');
  });

  it('reads a streamed Together answer', async () => {
    reply(
      'data: {"choices":[{"delta":{"content":"O"}}]}\n\n' +
        'data: {"choices":[{"delta":{"content":"K"}}]}\n\ndata: [DONE]\n\n',
    );
    await expect(probe('quiz', 'together')).resolves.toBeUndefined();
    expect(sent().body).toMatchObject({ stream: true });
  });

  it('retries Together once with a top_p the model accepts', async () => {
    reply({ error: { message: 'top_p must be within [0.98, 1]' } }, 400);
    reply('data: {"choices":[{"delta":{"content":"OK"}}]}\n\n');
    await probe('quiz', 'together');
    expect(sent(1).body).toMatchObject({ top_p: 0.98 });
  });

  it('offers a tool to agents that call tools, but not to the planner', async () => {
    reply(CHAT_OK);
    reply(CHAT_OK);
    await probe('agentExecutor', 'together');
    await probe('directoryAgent', 'together', { workflow: 'agentic' });
    expect(sent(0).body).toHaveProperty('tools');
    expect(sent(1).body).not.toHaveProperty('tools');
  });

  it('keeps the Gemini key out of the URL', async () => {
    reply({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] });
    await probe('quiz', 'gemini', { model: 'gemini-pro-latest' });
    expect(sent().url).toContain('/models/gemini-pro-latest:generateContent');
    expect(sent().url).not.toContain('secret-key');
  });

  it('calls the Decisions API outside the /api/v1 prefix', async () => {
    reply({ answers: { route_test: { type: 'noul', noul: 0.9 } } });
    await probe('promptDiagramDecision', 'openrouter', {
      modality: 'decision',
    });
    expect(sent().url).toBe('https://openrouter.test/api/alpha/decisions');
  });

  it('refuses a provider that production cannot use', async () => {
    await expect(
      probe('documentNarration', 'together', { modality: 'speech' }),
    ).rejects.toThrow('needs a Gemini connection');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
