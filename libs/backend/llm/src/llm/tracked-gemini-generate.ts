import { ApiError, type GoogleGenAI } from '@google/genai';
import type { LlmModality, ProviderCostCallRole } from '@shared-types';
import { getProviderCostContext } from '@study-forge/backend-billing/provider-cost/provider-cost-context';
import { normalizeGeminiUsageMetadata } from '@study-forge/backend-billing/provider-cost/provider-usage-normalizer';
import { recordLlmProviderResult } from '@study-forge/backend-billing/provider-cost/provider-cost-recorder';
import { withLangSmithTrace } from '@study-forge/backend-core/services/langsmith-tracing';

type GeminiGenerateContentRequest = Parameters<
  GoogleGenAI['models']['generateContent']
>[0];

export interface IGeminiGenerationTracking {
  connectionId?: string;
  modality?: LlmModality;
  callRole?: ProviderCostCallRole;
}

export const trackedGeminiGenerateContent = withLangSmithTrace(
  trackedGeminiGenerateContentImpl,
  { name: 'gemini_generate_content', runType: 'llm' },
);

/** A failed Gemini call without the provider's message, which can quote input. */
export class GeminiCallError extends Error {
  readonly status: number | undefined;

  constructor(error: unknown) {
    const status = error instanceof ApiError ? error.status : undefined;
    const kind = error instanceof Error ? error.name : typeof error;
    super(`Gemini call failed: ${kind}${status ? ` ${status}` : ''}`);
    this.name = 'GeminiCallError';
    this.status = status;
  }
}

/**
 * The same call for spoken answers. Its trace leaves out the words, because the
 * learner has not submitted them yet and may still delete them (ADR 026). Traces
 * also record thrown errors, so those are replaced inside the traced function.
 */
export const trackedGeminiTranscribe = withLangSmithTrace(
  async (
    ...args: Parameters<typeof trackedGeminiGenerateContentImpl>
  ): ReturnType<typeof trackedGeminiGenerateContentImpl> => {
    try {
      return await trackedGeminiGenerateContentImpl(...args);
    } catch (error) {
      throw new GeminiCallError(error);
    }
  },
  { name: 'gemini_transcribe', runType: 'llm', omitOutput: true },
);

async function trackedGeminiGenerateContentImpl(
  client: GoogleGenAI,
  request: GeminiGenerateContentRequest,
  tracking: IGeminiGenerationTracking = {},
): Promise<Awaited<ReturnType<GoogleGenAI['models']['generateContent']>>> {
  const startedAt = Date.now();
  const model =
    typeof request.model === 'string' ? request.model : 'gemini-unknown';
  const connectionId =
    tracking.connectionId ??
    getProviderCostContext()?.connectionId ??
    'gemini-platform';

  try {
    const response = await client.models.generateContent(request);
    const finishReason = response.candidates?.[0]?.finishReason;

    await recordLlmProviderResult({
      providerKind: 'gemini',
      connectionId,
      model,
      modality: tracking.modality ?? 'text',
      usage: normalizeGeminiUsageMetadata(response.usageMetadata) ?? undefined,
      status:
        finishReason && finishReason !== 'STOP' && finishReason !== 'FINISH_REASON_UNSPECIFIED'
          ? 'truncated'
          : 'ok',
      finishReason: finishReason ?? undefined,
      durationMs: Date.now() - startedAt,
      callRole: tracking.callRole ?? 'generation',
    });

    return response;
  } catch (error) {
    await recordLlmProviderResult({
      providerKind: 'gemini',
      connectionId,
      model,
      modality: tracking.modality ?? 'text',
      status: 'error',
      durationMs: Date.now() - startedAt,
      callRole: tracking.callRole ?? 'generation',
    });
    throw error;
  }
}
