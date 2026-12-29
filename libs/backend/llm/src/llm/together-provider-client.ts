import * as functions from 'firebase-functions';
import {
  buildTogetherChatBody,
  buildTogetherImageBody,
  resolveTogetherImageDimensions,
  TOGETHER_IMAGE_STEPS,
  type ILlmChatRequestConfig,
} from '@shared-types/llm-provider-requests';
import { topPInsideTogetherErrorRange } from '@shared-types/together-top-p';
import { buildImageMegapixelUsage } from '@study-forge/backend-billing/provider-cost/provider-usage-normalizer';
import { LlmEmptyResponseError } from './llm-empty-response-error';
import type { LlmProviderClient } from './llm-provider-client';
import {
  consumeTogetherChatCompletionStream,
  type ITogetherStreamedChatResult,
} from './together-chat-stream';
import type {
  LlmImageRequest,
  LlmImageResult,
  LlmTextRequest,
  LlmTextResult,
  LlmVisionRequest,
  LlmVisionResult,
} from './types';

/**
 * Together TS SDK default is 60s; production guidance for larger models / long
 * completions is 120–180s. Thinking models often need 32k max_tokens so reasoning
 * does not consume the entire completion budget.
 */
const TOGETHER_REQUEST_TIMEOUT_MS = 120_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseTogetherImageBase64(payload: unknown): string | null {
  if (
    !isRecord(payload) ||
    !Array.isArray(payload.data) ||
    payload.data.length === 0
  ) {
    return null;
  }

  const entry = payload.data[0];
  if (!isRecord(entry)) {
    return null;
  }

  const imageBase64 = entry.b64_json;
  if (typeof imageBase64 !== 'string' || imageBase64.length === 0) {
    return null;
  }

  return imageBase64;
}

function throwEmptyTogetherChatResponse(
  diagnostics: Pick<
    ITogetherStreamedChatResult,
    'finishReason' | 'hasReasoning' | 'reasoningLength'
  >,
  label: string,
  maxOutputTokens?: number,
): never {
  functions.logger.warn(`Empty Together ${label} response`, {
    ...diagnostics,
    maxOutputTokens,
  });

  if (diagnostics.finishReason === 'length' && diagnostics.hasReasoning) {
    throw new LlmEmptyResponseError(
      `Malformed or empty response from Together ${label}: output truncated after reasoning ` +
        `(finish_reason=length, reasoningLength=${diagnostics.reasoningLength}` +
        `${maxOutputTokens !== undefined ? `, maxOutputTokens=${maxOutputTokens}` : ''}). ` +
        'Increase maxOutputTokens for thinking models.',
    );
  }

  throw new LlmEmptyResponseError(
    `Malformed or empty response from Together ${label}`,
  );
}

async function fetchWithTimeout<T>(
  url: string,
  init: RequestInit,
  consumeResponse: (response: Response) => Promise<T>,
  timeoutMs: number = TOGETHER_REQUEST_TIMEOUT_MS,
): Promise<T> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
    });
    return await consumeResponse(response);
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error(`Together request timed out after ${timeoutMs}ms`);
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit,
  errorLabel: string,
  timeoutMs?: number,
): Promise<unknown> {
  return fetchWithTimeout<unknown>(
    url,
    init,
    async (response) => {
      if (!response.ok) {
        const errorText = await response.text().catch(() => '(unreadable)');
        throw new Error(`${errorLabel} ${response.status}: ${errorText}`);
      }

      return response.json();
    },
    timeoutMs,
  );
}

async function fetchTogetherChatCompletionStream(
  url: string,
  init: RequestInit,
  errorLabel: string,
  timeoutMs?: number,
): Promise<ITogetherStreamedChatResult> {
  return fetchWithTimeout(
    url,
    init,
    async (response) => {
      if (!response.ok) {
        const errorText = await response.text().catch(() => '(unreadable)');
        throw new Error(`${errorLabel} ${response.status}: ${errorText}`);
      }

      return consumeTogetherChatCompletionStream(response);
    },
    timeoutMs,
  );
}

async function requestTogetherChatStream(params: {
  url: string;
  apiKey: string;
  errorLabel: string;
  timeoutMs?: number;
  config: ILlmChatRequestConfig;
  messages: unknown[];
}): Promise<ITogetherStreamedChatResult> {
  const post = (topP: number | undefined) =>
    fetchTogetherChatCompletionStream(
      params.url,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify(
          buildTogetherChatBody({ ...params.config, topP }, params.messages),
        ),
      },
      params.errorLabel,
      params.timeoutMs,
    );

  try {
    return await post(params.config.topP);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const clampedTopP = topPInsideTogetherErrorRange(
      params.config.topP,
      message,
    );
    if (clampedTopP === undefined) {
      throw error;
    }

    functions.logger.warn('Retrying Together chat with clamped top_p', {
      model: params.config.model,
      topP: params.config.topP,
      clampedTopP,
    });
    return post(clampedTopP);
  }
}

export class TogetherProviderClient implements LlmProviderClient {
  constructor(
    private readonly apiKey: string,
    private readonly baseUrl: string,
    private readonly connectionId: string,
  ) {}

  private get chatCompletionsUrl(): string {
    return `${this.baseUrl.replace(/\/$/, '')}/chat/completions`;
  }

  private get imageGenerationsUrl(): string {
    return `${this.baseUrl.replace(/\/$/, '')}/images/generations`;
  }

  async generateText(request: LlmTextRequest): Promise<LlmTextResult> {
    const startedAt = Date.now();
    const streamed = await requestTogetherChatStream({
      url: this.chatCompletionsUrl,
      apiKey: this.apiKey,
      errorLabel: 'Together API error',
      timeoutMs: request.config.requestTimeoutMs,
      config: request.config,
      messages: [{ role: 'user', content: request.prompt }],
    });

    if (!streamed.text) {
      throwEmptyTogetherChatResponse(
        streamed,
        'API',
        request.config.maxOutputTokens,
      );
    }

    return {
      text: streamed.text,
      model: request.config.model,
      providerType: 'together',
      connectionId: this.connectionId,
      usage: streamed.usage,
      finishReason: streamed.finishReason ?? undefined,
      durationMs: Date.now() - startedAt,
    };
  }

  async generateVisionText(
    request: LlmVisionRequest,
  ): Promise<LlmVisionResult> {
    const startedAt = Date.now();
    const detail = request.detail ?? 'auto';

    const streamed = await requestTogetherChatStream({
      url: this.chatCompletionsUrl,
      apiKey: this.apiKey,
      errorLabel: 'Together vision API error',
      timeoutMs: request.config.requestTimeoutMs,
      config: request.config,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: request.prompt },
            {
              type: 'image_url',
              image_url: {
                url: request.imageDataUrl,
                detail,
              },
            },
          ],
        },
      ],
    });

    if (!streamed.text) {
      throwEmptyTogetherChatResponse(
        streamed,
        'vision API',
        request.config.maxOutputTokens,
      );
    }

    return {
      text: streamed.text,
      model: request.config.model,
      providerType: 'together',
      connectionId: this.connectionId,
      usage: streamed.usage,
      finishReason: streamed.finishReason ?? undefined,
      durationMs: Date.now() - startedAt,
    };
  }

  async generateImage(request: LlmImageRequest): Promise<LlmImageResult> {
    const startedAt = Date.now();
    const { width, height } = resolveTogetherImageDimensions(
      request.imageConfig?.aspectRatio,
    );

    const body = JSON.stringify(
      buildTogetherImageBody({
        model: request.config.model,
        prompt: request.prompt,
        aspectRatio: request.imageConfig?.aspectRatio,
      }),
    );

    const payload = await fetchJsonWithTimeout(
      this.imageGenerationsUrl,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body,
      },
      'Together image API error',
      request.config.requestTimeoutMs,
    );

    const imageBase64 = parseTogetherImageBase64(payload);
    if (!imageBase64) {
      throw new Error('Malformed or empty image response from Together API');
    }

    return {
      imageBase64,
      model: request.config.model,
      providerType: 'together',
      connectionId: this.connectionId,
      usage: buildImageMegapixelUsage({
        width,
        height,
        steps: TOGETHER_IMAGE_STEPS,
      }),
      durationMs: Date.now() - startedAt,
    };
  }
}
