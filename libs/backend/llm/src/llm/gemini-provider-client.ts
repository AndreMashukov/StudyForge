import { GoogleGenAI } from '@google/genai';
import { logger } from 'firebase-functions/v2';
import type { LlmProviderClient } from './llm-provider-client';
import { trackedGeminiGenerateContent } from './tracked-gemini-generate';
import type {
  LlmImageRequest,
  LlmImageResult,
  LlmTextRequest,
  LlmTextResult,
  LlmVisionRequest,
  LlmVisionResult,
} from './types';
import { resolveGeminiThinkingBudget } from '@shared-types/gemini-thinking-budget';

export class GeminiProviderClient implements LlmProviderClient {
  constructor(
    private readonly apiKey: string,
    private readonly connectionId: string,
  ) {}

  async generateText(request: LlmTextRequest): Promise<LlmTextResult> {
    const startedAt = Date.now();
    const client = new GoogleGenAI({ apiKey: this.apiKey });
    const thinkingBudget = resolveGeminiThinkingBudget({
      model: request.config.model,
      thinkingBudget: request.config.thinkingBudget,
      disableReasoning: request.config.disableReasoning,
    });
    const response = await trackedGeminiGenerateContent(
      client,
      {
        model: request.config.model,
        contents: request.prompt,
        config: {
          temperature: request.config.temperature,
          topK: request.config.topK,
          topP: request.config.topP,
          maxOutputTokens: request.config.maxOutputTokens,
          ...(request.config.responseMimeType
            ? { responseMimeType: request.config.responseMimeType }
            : {}),
          ...(request.config.responseSchema
            ? { responseSchema: request.config.responseSchema }
            : {}),
          ...(thinkingBudget !== undefined
            ? {
                thinkingConfig: { thinkingBudget },
              }
            : {}),
        },
      },
      { connectionId: this.connectionId },
    );

    const text = response.text;
    if (!text) {
      throw new Error('Empty response from Gemini API');
    }

    const finishReason = response.candidates?.[0]?.finishReason;
    if (finishReason && finishReason !== 'STOP') {
      // Caller may still recover truncated JSON (e.g. missing closing brace).
      logger.warn('Gemini text generation stopped before STOP', {
        finishReason,
        responseLength: text.length,
        model: request.config.model,
      });
    }

    return {
      text,
      model: request.config.model,
      providerType: 'gemini',
      connectionId: this.connectionId,
      finishReason,
      durationMs: Date.now() - startedAt,
    };
  }

  async generateVisionText(
    request: LlmVisionRequest,
  ): Promise<LlmVisionResult> {
    void request;
    throw new Error(
      'Gemini vision is handled by GeminiService.generateDocumentFromScreenshot',
    );
  }

  async generateImage(request: LlmImageRequest): Promise<LlmImageResult> {
    void request;
    throw new Error(
      'Gemini image generation is handled by GeminiService slide image methods',
    );
  }
}
