import type { LlmProviderKind } from './index';
import { DEFAULT_LLM_GENERATION_SETTINGS } from './llm-generation-settings';
import { togetherReasoningBodyExtras } from './together-reasoning-body';

/**
 * Request bodies for the LLM providers. The functions backend sends these for
 * real generations and the admin route test sends them with a tiny prompt, so a
 * route that passes the test is accepted with the same parameters in production.
 */

const DEFAULT_MAX_OUTPUT_TOKENS = 16_384;

export interface ILlmChatRequestConfig {
  model: string;
  temperature?: number;
  topP?: number;
  maxOutputTokens?: number;
  disableReasoning?: boolean;
}

function chatSampling(config: ILlmChatRequestConfig): Record<string, unknown> {
  return {
    temperature:
      config.temperature ?? DEFAULT_LLM_GENERATION_SETTINGS.temperature,
    top_p: config.topP,
    max_tokens: config.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
  };
}

export function buildOpenRouterChatBody(
  config: ILlmChatRequestConfig,
  messages: unknown[],
): Record<string, unknown> {
  return {
    model: config.model,
    messages,
    ...chatSampling(config),
    ...(config.disableReasoning ? { reasoning: { enabled: false } } : {}),
  };
}

export function buildTogetherChatBody(
  config: ILlmChatRequestConfig,
  messages: unknown[],
): Record<string, unknown> {
  return {
    model: config.model,
    messages,
    // Some Together models (e.g. Qwen3.7-Plus) reject non-streaming requests.
    // Artifact generation still buffers the full text before parse/persist.
    stream: true,
    // Together omits token usage on SSE chunks unless this is set. The extra
    // trailing usage event is required for provider-cost estimates.
    stream_options: { include_usage: true },
    ...chatSampling(config),
    ...togetherReasoningBodyExtras(config.model, config.disableReasoning),
  };
}

export function buildMiniMaxChatBody(
  config: ILlmChatRequestConfig,
  messages: unknown[],
): Record<string, unknown> {
  return {
    model: config.model,
    messages,
    ...chatSampling(config),
    ...miniMaxReasoningBodyExtras(config.disableReasoning),
  };
}

function miniMaxReasoningBodyExtras(
  disableReasoning?: boolean,
): Record<string, unknown> {
  return {
    reasoning_split: true,
    ...(disableReasoning ? { thinking: { type: 'disabled' } } : {}),
  };
}

/** Provider-specific extras for agent tool-chat requests. */
export function buildToolChatBodyExtras(
  providerKind: LlmProviderKind,
  config: ILlmChatRequestConfig,
): Record<string, unknown> {
  if (providerKind === 'together') {
    return togetherReasoningBodyExtras(config.model, config.disableReasoning);
  }
  if (providerKind === 'minimax') {
    return miniMaxReasoningBodyExtras(config.disableReasoning);
  }
  return {};
}

/** Agent chat request. Every provider takes it in the OpenAI wire format. */
export function buildToolChatBody(input: {
  providerKind: LlmProviderKind;
  config: ILlmChatRequestConfig;
  messages: unknown[];
  tools: unknown[];
  stream: boolean;
}): Record<string, unknown> {
  return {
    model: input.config.model,
    messages: input.messages,
    stream: input.stream,
    ...chatSampling(input.config),
    ...buildToolChatBodyExtras(input.providerKind, input.config),
    ...(input.stream && input.providerKind === 'together'
      ? { stream_options: { include_usage: true } }
      : {}),
    ...(input.tools.length > 0
      ? { tools: input.tools, tool_choice: 'auto' }
      : {}),
  };
}

export interface ILlmImageRequestConfig {
  model: string;
  prompt: string;
  aspectRatio?: string;
  imageSize?: string;
}

export function buildOpenRouterImageBody(
  config: ILlmImageRequestConfig,
): Record<string, unknown> {
  const imageConfig = {
    ...(config.aspectRatio ? { aspect_ratio: config.aspectRatio } : {}),
    ...(config.imageSize ? { image_size: config.imageSize } : {}),
  };

  return {
    model: config.model,
    messages: [{ role: 'user', content: config.prompt }],
    modalities: ['image', 'text'],
    ...(Object.keys(imageConfig).length > 0
      ? { image_config: imageConfig }
      : {}),
  };
}

export const TOGETHER_IMAGE_STEPS = 4;

export function resolveTogetherImageDimensions(aspectRatio?: string): {
  width: number;
  height: number;
} {
  switch (aspectRatio) {
    case '16:9':
      return { width: 1024, height: 576 };
    case '9:16':
      return { width: 576, height: 1024 };
    case '4:3':
      return { width: 1024, height: 768 };
    case '3:4':
      return { width: 768, height: 1024 };
    case '1:1':
    default:
      return { width: 1024, height: 1024 };
  }
}

export function buildTogetherImageBody(
  config: ILlmImageRequestConfig,
): Record<string, unknown> {
  return {
    model: config.model,
    prompt: config.prompt,
    ...resolveTogetherImageDimensions(config.aspectRatio),
    steps: TOGETHER_IMAGE_STEPS,
    n: 1,
    response_format: 'base64',
  };
}

export function buildMiniMaxImageBody(
  config: ILlmImageRequestConfig,
): Record<string, unknown> {
  return {
    model: config.model,
    prompt: config.prompt,
    aspect_ratio: config.aspectRatio ?? '16:9',
    response_format: 'base64',
    n: 1,
  };
}
