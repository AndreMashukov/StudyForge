import type { IProviderUsageUnits } from '@shared-types/provider-cost';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function asNonNegativeInt(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return undefined;
  }
  return Math.floor(value);
}

function compactUsage(units: IProviderUsageUnits): IProviderUsageUnits {
  const compact: IProviderUsageUnits = {};
  if (units.inputTokens !== undefined) compact.inputTokens = units.inputTokens;
  if (units.outputTokens !== undefined) compact.outputTokens = units.outputTokens;
  if (units.cachedInputTokens !== undefined) {
    compact.cachedInputTokens = units.cachedInputTokens;
  }
  if (units.reasoningTokens !== undefined) compact.reasoningTokens = units.reasoningTokens;
  if (units.totalTokens !== undefined) compact.totalTokens = units.totalTokens;
  if (units.megapixels !== undefined) compact.megapixels = units.megapixels;
  if (units.steps !== undefined) compact.steps = units.steps;
  return compact;
}

/** OpenAI-compatible usage object (Together, OpenRouter, MiniMax). */
export function normalizeOpenAiCompatibleUsage(
  usage: unknown,
): IProviderUsageUnits | null {
  if (!isRecord(usage)) {
    return null;
  }

  const promptTokens = asNonNegativeInt(usage.prompt_tokens);
  const completionTokens = asNonNegativeInt(usage.completion_tokens);
  const totalTokens = asNonNegativeInt(usage.total_tokens);

  const details = isRecord(usage.prompt_tokens_details)
    ? usage.prompt_tokens_details
    : isRecord(usage.input_tokens_details)
      ? usage.input_tokens_details
      : null;
  const cachedInputTokens =
    details && asNonNegativeInt(details.cached_tokens) !== undefined
      ? asNonNegativeInt(details.cached_tokens)
      : asNonNegativeInt(usage.cached_tokens);

  const completionDetails = isRecord(usage.completion_tokens_details)
    ? usage.completion_tokens_details
    : null;
  const reasoningTokens =
    completionDetails && asNonNegativeInt(completionDetails.reasoning_tokens) !== undefined
      ? asNonNegativeInt(completionDetails.reasoning_tokens)
      : undefined;

  if (
    promptTokens === undefined &&
    completionTokens === undefined &&
    totalTokens === undefined
  ) {
    return null;
  }

  return compactUsage({
    inputTokens: promptTokens,
    outputTokens: completionTokens,
    cachedInputTokens,
    reasoningTokens,
    totalTokens,
  });
}

/** Gemini usageMetadata from @google/genai responses. */
export function normalizeGeminiUsageMetadata(
  usageMetadata: unknown,
): IProviderUsageUnits | null {
  if (!isRecord(usageMetadata)) {
    return null;
  }

  const promptTokens = asNonNegativeInt(usageMetadata.promptTokenCount);
  const outputTokens =
    asNonNegativeInt(usageMetadata.candidatesTokenCount) ??
    asNonNegativeInt(usageMetadata.responseTokenCount);
  const reasoningTokens = asNonNegativeInt(usageMetadata.thoughtsTokenCount);
  const cachedInputTokens = asNonNegativeInt(usageMetadata.cachedContentTokenCount);
  const totalTokens = asNonNegativeInt(usageMetadata.totalTokenCount);

  if (
    promptTokens === undefined &&
    outputTokens === undefined &&
    reasoningTokens === undefined &&
    totalTokens === undefined
  ) {
    return null;
  }

  return compactUsage({
    inputTokens: promptTokens,
    outputTokens: outputTokens,
    cachedInputTokens,
    reasoningTokens,
    totalTokens,
  });
}

export interface IImageMegapixelUsageParams {
  width: number;
  height: number;
  steps?: number;
}

export function buildImageMegapixelUsage(
  params: IImageMegapixelUsageParams,
): IProviderUsageUnits {
  const megapixels = (params.width * params.height) / 1_000_000;
  return {
    megapixels,
    steps: params.steps,
  };
}

export function buildEmbeddingBatchUsage(totalTokens: number): IProviderUsageUnits {
  return {
    inputTokens: totalTokens,
    outputTokens: 0,
    totalTokens,
  };
}
