import type {
  IProviderRateCatalogEntry,
  LlmProviderKind,
  ProviderCostMeter,
} from '@shared-types';

export const GEMINI_3_8_FLASH_LITE_TTS_MODEL = 'gemini-3.8-flash-lite-tts';

export const GEMINI_TTS_PRICING_URL =
  'https://aistudio.google.com/docs/pricing#gemini-3.8-flash-lite-tts';

export const MINIMAX_PRICING_URL =
  'https://platform.minimax.io/docs/guides/pricing-paygo';

/**
 * Checked-in fallback rates (USD). Together values from GET /v1/models, Aug 2026.
 * MiniMax's GET /v1/models carries no prices, so its rates live only here
 * (MiniMax pay-as-you-go page, Dec 2026; MiniMax-M3 is the standard tier for
 * inputs up to 512K tokens).
 */
export const FALLBACK_PROVIDER_RATE_CATALOG: IProviderRateCatalogEntry[] = [
  {
    id: `gemini__${GEMINI_3_8_FLASH_LITE_TTS_MODEL}__2026-09-22`,
    providerKind: 'gemini',
    model: GEMINI_3_8_FLASH_LITE_TTS_MODEL,
    meter: 'token',
    source: GEMINI_TTS_PRICING_URL,
    effectiveFrom: '2026-09-22',
    inputUsdPer1M: 0.5,
    outputUsdPer1M: 6,
  },
  {
    id: `gemini__${GEMINI_3_8_FLASH_LITE_TTS_MODEL}__2027-01-01`,
    providerKind: 'gemini',
    model: GEMINI_3_8_FLASH_LITE_TTS_MODEL,
    meter: 'token',
    source: GEMINI_TTS_PRICING_URL,
    effectiveFrom: '2027-01-01',
    inputUsdPer1M: 1,
    outputUsdPer1M: 12,
  },
  {
    id: 'together-minimax-m3',
    providerKind: 'together',
    model: 'MiniMaxAI/MiniMax-M3',
    meter: 'token',
    inputUsdPer1M: 0.3,
    outputUsdPer1M: 1.2,
    cachedInputUsdPer1M: 0.06,
    source: 'fallback_catalog',
  },
  {
    id: 'together-qwen37-plus',
    providerKind: 'together',
    model: 'Qwen/Qwen3.7-Plus',
    meter: 'token',
    inputUsdPer1M: 0.32,
    outputUsdPer1M: 1.28,
    source: 'fallback_catalog',
  },
  {
    id: 'together-qwen38-24t',
    providerKind: 'together',
    model: 'Qwen/Qwen3.8-2.4T-A95B',
    meter: 'token',
    inputUsdPer1M: 2.5,
    outputUsdPer1M: 6.25,
    cachedInputUsdPer1M: 0.5,
    source: 'fallback_catalog',
  },
  {
    id: 'together-glm-52',
    providerKind: 'together',
    model: 'zai-org/GLM-5.2',
    meter: 'token',
    inputUsdPer1M: 1.4,
    outputUsdPer1M: 4.4,
    cachedInputUsdPer1M: 0.26,
    source: 'fallback_catalog',
  },
  {
    id: 'together-e5-large',
    providerKind: 'together',
    model: 'intfloat/multilingual-e5-large-instruct',
    meter: 'embedding_token',
    inputUsdPer1M: 0.02,
    outputUsdPer1M: 0.02,
    source: 'fallback_catalog',
  },
  {
    id: 'openrouter-e5-large',
    providerKind: 'openrouter',
    model: 'intfloat/multilingual-e5-large',
    meter: 'embedding_token',
    inputUsdPer1M: 0.01,
    outputUsdPer1M: 0,
    source: 'fallback_catalog',
  },
  {
    id: 'together-flux-schnell',
    providerKind: 'together',
    model: 'black-forest-labs/FLUX.1-schnell',
    meter: 'image_megapixel',
    imageUsdPerMegapixel: 0.0027,
    defaultSteps: 4,
    source: 'fallback_catalog',
  },
  {
    id: 'together-deepseek-v4-pro',
    providerKind: 'together',
    model: 'deepseek-ai/DeepSeek-V4-Pro',
    meter: 'token',
    inputUsdPer1M: 1.74,
    outputUsdPer1M: 3.48,
    cachedInputUsdPer1M: 0.2,
    source: 'fallback_catalog',
  },
  {
    id: 'together-kimi-k27-code',
    providerKind: 'together',
    model: 'moonshotai/Kimi-K2.7-Code',
    meter: 'token',
    inputUsdPer1M: 0.95,
    outputUsdPer1M: 4.0,
    cachedInputUsdPer1M: 0.19,
    source: 'fallback_catalog',
  },
  {
    id: 'together-kimi-k3',
    providerKind: 'together',
    model: 'moonshotai/Kimi-K3',
    meter: 'token',
    inputUsdPer1M: 3.0,
    outputUsdPer1M: 15.0,
    cachedInputUsdPer1M: 0.3,
    source: 'fallback_catalog',
  },
  {
    id: 'minimax__MiniMax-M3',
    providerKind: 'minimax',
    model: 'MiniMax-M3',
    meter: 'token',
    inputUsdPer1M: 0.3,
    outputUsdPer1M: 1.2,
    cachedInputUsdPer1M: 0.06,
    source: MINIMAX_PRICING_URL,
  },
  {
    id: 'minimax__MiniMax-M3.1-Flash',
    providerKind: 'minimax',
    model: 'MiniMax-M3.1-Flash',
    meter: 'token',
    inputUsdPer1M: 0.15,
    outputUsdPer1M: 0.6,
    cachedInputUsdPer1M: 0.015,
    source: MINIMAX_PRICING_URL,
  },
  {
    id: 'minimax__MiniMax-M4',
    providerKind: 'minimax',
    model: 'MiniMax-M4',
    meter: 'token',
    inputUsdPer1M: 0.8,
    outputUsdPer1M: 3.1,
    cachedInputUsdPer1M: 0.05,
    source: MINIMAX_PRICING_URL,
  },
  {
    id: 'minimax__MiniMax-M4-Highspeed',
    providerKind: 'minimax',
    model: 'MiniMax-M4-Highspeed',
    meter: 'token',
    inputUsdPer1M: 1.6,
    outputUsdPer1M: 6.2,
    cachedInputUsdPer1M: 0.1,
    source: MINIMAX_PRICING_URL,
  },
  {
    id: 'gemini-flash',
    providerKind: 'gemini',
    model: 'gemini-2.5-flash',
    meter: 'token',
    inputUsdPer1M: 0.15,
    outputUsdPer1M: 0.6,
    source: 'fallback_catalog',
  },
  {
    id: 'gemini-3.5-flash-lite',
    providerKind: 'gemini',
    model: 'gemini-3.5-flash-lite',
    meter: 'token',
    inputUsdPer1M: 0.3,
    outputUsdPer1M: 2.5,
    source: 'fallback_catalog',
  },
  {
    id: 'gemini-pro-latest',
    providerKind: 'gemini',
    model: 'gemini-pro-latest',
    meter: 'token',
    inputUsdPer1M: 1.25,
    outputUsdPer1M: 5.0,
    source: 'fallback_catalog',
  },
  {
    id: 'gemini-image-preview',
    providerKind: 'gemini',
    model: 'gemini-3.1-flash-image-preview',
    meter: 'image_megapixel',
    imageUsdPerMegapixel: 0.039,
    defaultSteps: 1,
    source: 'fallback_catalog',
  },
];

export function buildRateCatalogDocId(
  providerKind: LlmProviderKind,
  model: string,
  effectiveFrom?: string,
): string {
  const normalizedModel = model.trim().replace(/\//g, '__');
  const baseId = `${providerKind}__${normalizedModel}`;
  return effectiveFrom ? `${baseId}__${effectiveFrom}` : baseId;
}

export function lookupFallbackRate(
  providerKind: LlmProviderKind,
  model: string,
  meter: ProviderCostMeter,
  occurredAt: string = new Date().toISOString(),
): IProviderRateCatalogEntry | undefined {
  const date = occurredAt.slice(0, 10);
  const candidates = FALLBACK_PROVIDER_RATE_CATALOG.filter(
    (entry) =>
      entry.providerKind === providerKind &&
      entry.model === model &&
      (!entry.effectiveFrom || entry.effectiveFrom <= date),
  ).sort((left, right) =>
    (right.effectiveFrom ?? '').localeCompare(left.effectiveFrom ?? ''),
  );

  return candidates.find((entry) => entry.meter === meter) ?? candidates[0];
}
