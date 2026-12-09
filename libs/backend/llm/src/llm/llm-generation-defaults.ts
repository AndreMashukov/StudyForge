import type {
  ILlmGenerationRuntimeSettings,
  LlmGenerationFlowId,
  LlmGenerationProfileId,
} from '@shared-types';
import {
  DEFAULT_LLM_GENERATION_SETTINGS,
  resolveLlmGenerationFlowRuntimeSettings,
} from '@shared-types/llm-generation-settings';
import type { LlmTextConfig } from './types';

export interface IApplyLlmGenerationDefaultsOptions {
  profile?: LlmGenerationProfileId;
  flow?: LlmGenerationFlowId;
}

function mergeRuntimeWithOverrides(
  base: ILlmGenerationRuntimeSettings,
  overrides?: Partial<ILlmGenerationRuntimeSettings>,
): ILlmGenerationRuntimeSettings {
  if (!overrides) {
    return { ...base };
  }

  const merged: ILlmGenerationRuntimeSettings = {
    requestTimeoutMs: overrides.requestTimeoutMs ?? base.requestTimeoutMs,
    maxOutputTokens: overrides.maxOutputTokens ?? base.maxOutputTokens,
    temperature: overrides.temperature ?? base.temperature,
    topK: overrides.topK ?? base.topK,
    topP: overrides.topP ?? base.topP,
    disableReasoning: overrides.disableReasoning ?? base.disableReasoning,
  };

  const thinkingBudget =
    overrides.thinkingBudget !== undefined
      ? overrides.thinkingBudget
      : base.thinkingBudget;
  if (thinkingBudget !== undefined) {
    merged.thinkingBudget = thinkingBudget;
  }

  return merged;
}

/**
 * Fill a text config's generation settings from code (ADR 022): the step's
 * seed, else the profile's seed, else the global defaults. Values the call site
 * already set win. Pure and synchronous — nothing is read from storage.
 */
export function applyLlmGenerationDefaults(
  config: LlmTextConfig,
  options?: IApplyLlmGenerationDefaultsOptions,
): LlmTextConfig {
  const layered = resolveLlmGenerationFlowRuntimeSettings(
    DEFAULT_LLM_GENERATION_SETTINGS,
    { profileId: options?.profile, flowId: options?.flow },
  );

  const resolved = mergeRuntimeWithOverrides(layered, {
    requestTimeoutMs: config.requestTimeoutMs,
    maxOutputTokens: config.maxOutputTokens,
    temperature: config.temperature,
    topK: config.topK,
    topP: config.topP,
    disableReasoning: config.disableReasoning,
    thinkingBudget: config.thinkingBudget,
  });

  return {
    ...config,
    requestTimeoutMs: resolved.requestTimeoutMs,
    maxOutputTokens: resolved.maxOutputTokens,
    temperature: resolved.temperature,
    topK: resolved.topK,
    topP: resolved.topP,
    disableReasoning: resolved.disableReasoning,
    ...(resolved.thinkingBudget !== undefined
      ? { thinkingBudget: resolved.thinkingBudget }
      : {}),
  };
}
