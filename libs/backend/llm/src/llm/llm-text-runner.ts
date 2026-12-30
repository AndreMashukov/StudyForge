import * as functions from 'firebase-functions';
import {
  LlmGenerationRouteResolver,
  type GenerationRouteResolution,
  type LlmGenerationRouteOptions,
} from './llm-generation-route-resolver';
import type { LlmCapability, LlmTextConfig } from './types';
import { LlmProviderClientFactory } from './llm-provider-client-factory';
import {
  applyLlmGenerationDefaults,
  type IApplyLlmGenerationDefaultsOptions,
} from './llm-generation-defaults';
import {
  trackLlmProviderError,
  trackLlmProviderTextResult,
} from './llm-provider-call-tracking';
import { withLangSmithTrace } from '@study-forge/backend-core/services/langsmith-tracing';
import { assertLlmResponseNotTruncated } from './llm-truncated-response-error';

export interface TextRouteContext {
  resolution: GenerationRouteResolution;
  usesExternalProvider: boolean;
}

export async function resolveTextRoute(
  userId: string,
  capability: LlmCapability,
  logLabel: string,
  options?: Omit<LlmGenerationRouteOptions, 'userId'>,
): Promise<TextRouteContext> {
  const resolution = await LlmGenerationRouteResolver.resolve(capability, {
    ...options,
    userId,
  });

  functions.logger.info(`LLM route resolved for ${logLabel}`, {
    userId,
    capability,
    kind: resolution.kind,
    providerType: resolution.route.providerType,
    model: resolution.route.model,
    userGroupId: resolution.userGroupId,
    llmSetupId: resolution.llmSetupId,
    workflow: resolution.workflow,
  });

  return {
    resolution,
    usesExternalProvider: resolution.route.providerType !== 'gemini',
  };
}

export interface IExternalProviderTextOptions extends IApplyLlmGenerationDefaultsOptions {
  requireCompleteResponse?: boolean;
}

export function buildRoutedTextConfig(
  model: string,
  options?: IApplyLlmGenerationDefaultsOptions & Partial<LlmTextConfig>,
): LlmTextConfig {
  const { profile, flow, ...overrides } = options ?? {};
  return applyLlmGenerationDefaults({ model, ...overrides }, { profile, flow });
}

export const generateExternalProviderText = withLangSmithTrace(
  generateExternalProviderTextImpl,
  { name: 'external_provider_text', runType: 'llm' },
);

async function generateExternalProviderTextImpl(
  ctx: TextRouteContext,
  prompt: string,
  config: LlmTextConfig,
  successLogMessage: string,
  options?: IExternalProviderTextOptions,
): Promise<string> {
  const configWithDefaults = applyLlmGenerationDefaults(config, options);
  const client = LlmProviderClientFactory.create(
    ctx.resolution.route,
    ctx.resolution.providerApiKey,
  );
  const startedAt = Date.now();
  const result = await client.generateText({
    prompt,
    config: configWithDefaults,
  }).catch(async (error: unknown) => {
    await trackLlmProviderError({
      providerKind: ctx.resolution.route.providerType,
      connectionId: ctx.resolution.route.connectionId,
      model: ctx.resolution.route.model,
      modality: 'text',
      startedAt,
    });
    throw error;
  });

  if (result.providerType !== 'gemini') {
    await trackLlmProviderTextResult(result, { startedAt });
  }

  if (options?.requireCompleteResponse) {
    assertLlmResponseNotTruncated(result.finishReason);
  }

  functions.logger.info(successLogMessage, {
    model: result.model,
    responseLength: result.text.length,
  });

  return result.text;
}

/** @deprecated Use generateExternalProviderText */
export const generateOpenRouterText = generateExternalProviderText;

/** @deprecated Use usesExternalProvider */
export function usesOpenRouter(ctx: TextRouteContext): boolean {
  return ctx.usesExternalProvider;
}
