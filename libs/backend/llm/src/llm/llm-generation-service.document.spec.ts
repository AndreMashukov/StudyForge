import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GenerationRouteResolution } from './llm-generation-route-resolver';
import type { IGenerateTextOptions } from './types';

const { generateGeminiMock, resolveRouteMock, trackTextMock, trackErrorMock } = vi.hoisted(() => ({
  generateGeminiMock: vi.fn(),
  resolveRouteMock: vi.fn(),
  trackTextMock: vi.fn(),
  trackErrorMock: vi.fn(),
}));

vi.mock('firebase-functions', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('./tracked-gemini-generate', () => ({
  trackedGeminiGenerateContent: generateGeminiMock,
}));
vi.mock('./llm-generation-route-resolver', () => ({
  LlmGenerationRouteResolver: { resolve: resolveRouteMock },
}));
vi.mock('./llm-provider-call-tracking', () => ({
  trackLlmProviderTextResult: trackTextMock,
  trackLlmProviderError: trackErrorMock,
  trackLlmProviderImageResult: vi.fn(),
  trackLlmProviderVisionResult: vi.fn(),
}));
vi.mock('@study-forge/backend-artifacts/flashcards/flashcard-chunked-generator', () => ({
  generateFlashcardsChunked: vi.fn(),
}));
vi.mock('@study-forge/backend-artifacts/diagram-quiz/diagram-quiz-chunked-generator', () => ({
  generateDiagramQuizChunked: vi.fn(),
}));

import { LlmGenerationService } from './llm-generation-service';
import { LlmTruncatedResponseError } from './llm-truncated-response-error';

const prompt = 'Convert this source to complete HTML';
const partial = '<h1>Source</h1><p>Incomplete';
const complete = '<h1>Source</h1><p>Complete.</p>';

function route(providerType: 'gemini' | 'openrouter'): GenerationRouteResolution {
  return {
    kind: 'sourceDocumentEnhancement',
    userGroupId: 'group',
    llmSetupId: 'setup',
    workflow: 'direct',
    modality: 'text',
    providerApiKey: 'test',
    route: {
      providerType,
      connectionId: 'connection',
      model: providerType === 'gemini' ? 'gemini-pro-latest' : 'provider/model',
      fallbackUsed: false,
    },
  };
}

function generateSource(requireCompleteResponse = true) {
  return LlmGenerationService.generateText('user', 'sourceDocumentEnhancement', prompt, {
    flow: 'sourceDocumentEnhancement',
    requireCompleteResponse,
  });
}

function generatePrompt(options?: IGenerateTextOptions) {
  return LlmGenerationService.generateText('user', 'documentFromPrompt', prompt, {
    profile: 'structuredArtifact',
    requireCompleteResponse: true,
    ...options,
  });
}

function geminiReply(text: string, finishReason: string) {
  return { text, candidates: [{ finishReason }] };
}

function openRouterReply(text: string, finishReason: string) {
  return new Response(JSON.stringify({ choices: [{ finish_reason: finishReason, message: { content: text } }] }));
}

describe('complete document text generation', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('GEMINI_API_KEY', 'test');
    vi.stubEnv('LANGSMITH_TRACING', 'false');
    resolveRouteMock.mockResolvedValue(route('gemini'));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('discards a MAX_TOKENS draft and retries the full prompt using the draft budget', async () => {
    generateGeminiMock
      .mockResolvedValueOnce(geminiReply(partial, 'MAX_TOKENS'))
      .mockResolvedValueOnce(geminiReply(complete, 'STOP'));

    await expect(generatePrompt()).resolves.toBe(complete);
    expect(generateGeminiMock).toHaveBeenCalledTimes(2);
    expect(generateGeminiMock.mock.calls[0][1].config.maxOutputTokens).toBe(16_384);
    expect(generateGeminiMock.mock.calls[1][1].contents).toContain(prompt);
    expect(generateGeminiMock.mock.calls[1][1].contents).toContain('previous response reached the output token limit');
  });

  it('uses the caller retry instruction without automatically requesting concise wording', async () => {
    generateGeminiMock
      .mockResolvedValueOnce(geminiReply(partial, 'MAX_TOKENS'))
      .mockResolvedValueOnce(geminiReply(complete, 'STOP'));
    const instruction = 'Return the entire revised document. Do not shorten or omit sections.';

    await expect(generatePrompt({ truncationRetryInstruction: instruction })).resolves.toBe(complete);
    const retryPrompt = generateGeminiMock.mock.calls[1][1].contents;
    expect(retryPrompt).toContain(instruction);
    expect(retryPrompt).not.toContain('Use concise wording');
  });

  it('fails a token-limited faithful conversion with an actionable source-too-long error', async () => {
    generateGeminiMock.mockResolvedValueOnce(geminiReply(partial, 'MAX_TOKENS'));

    await expect(generateSource()).rejects.toMatchObject({
      name: 'LlmTruncatedResponseError',
      message: expect.stringContaining('Source too long for a complete faithful conversion'),
    });
    expect(generateGeminiMock).toHaveBeenCalledOnce();
    expect(generateGeminiMock.mock.calls[0][1].config.maxOutputTokens).toBe(32_768);
  });

  it('fails explicitly when both responses are truncated, including reasoning-only output', async () => {
    generateGeminiMock
      .mockResolvedValueOnce(geminiReply('', 'MAX_TOKENS'))
      .mockResolvedValueOnce(geminiReply(partial, 'MAX_TOKENS'));

    await expect(generatePrompt()).rejects.toBeInstanceOf(LlmTruncatedResponseError);
    expect(generateGeminiMock).toHaveBeenCalledTimes(2);
  });

  it('returns a completed response without retrying', async () => {
    generateGeminiMock.mockResolvedValueOnce(geminiReply(complete, 'STOP'));
    await expect(generateSource()).resolves.toBe(complete);
    expect(generateGeminiMock).toHaveBeenCalledTimes(1);
  });

  it('preserves partial-response behavior for callers that have not opted in', async () => {
    generateGeminiMock.mockResolvedValueOnce(geminiReply(partial, 'MAX_TOKENS'));
    await expect(generateSource(false)).resolves.toBe(partial);
    expect(generateGeminiMock).toHaveBeenCalledTimes(1);
  });

  it('rejects an OpenRouter length stop and records each provider call once', async () => {
    resolveRouteMock.mockResolvedValue(route('openrouter'));
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(openRouterReply(partial, 'length'))
      .mockResolvedValueOnce(openRouterReply(complete, 'stop'));
    vi.stubGlobal('fetch', fetchMock);

    await expect(generatePrompt()).resolves.toBe(complete);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(trackTextMock).toHaveBeenCalledTimes(2);
    expect(trackTextMock).toHaveBeenNthCalledWith(1, expect.objectContaining({ finishReason: 'length' }), expect.anything());
    expect(trackErrorMock).not.toHaveBeenCalled();
  });

  it('fails a faithful conversion on an OpenRouter length stop without a condensed retry', async () => {
    resolveRouteMock.mockResolvedValue(route('openrouter'));
    const fetchMock = vi.fn().mockResolvedValueOnce(openRouterReply(partial, 'length'));
    vi.stubGlobal('fetch', fetchMock);

    await expect(generateSource()).rejects.toThrow('Source too long');
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(trackTextMock).toHaveBeenCalledOnce();
    expect(trackErrorMock).not.toHaveBeenCalled();
  });
});
