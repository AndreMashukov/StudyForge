import {
  applyLlmGenerationFlowOverrides,
  type LlmGenerationFlowId,
} from './llm-generation-flows';

export interface ILlmGenerationRuntimeSettings {
  requestTimeoutMs: number;
  maxOutputTokens: number;
  temperature: number;
  topK: number;
  topP: number;
  disableReasoning: boolean;
  thinkingBudget?: number;
}

export type LlmGenerationProfileId =
  | 'structuredArtifact'
  | 'explanatoryChat'
  | 'longformContent'
  | 'faithfulEdit'
  | 'deterministicUtility';

export type ILlmGenerationProfileOverrides = Partial<
  Omit<ILlmGenerationRuntimeSettings, 'requestTimeoutMs'>
>;

export const DEFAULT_LLM_GENERATION_PROFILES: Record<
  LlmGenerationProfileId,
  ILlmGenerationProfileOverrides
> = {
  structuredArtifact: {
    temperature: 0.4,
    maxOutputTokens: 16_384,
    disableReasoning: true,
  },
  explanatoryChat: {
    temperature: 0.7,
    maxOutputTokens: 8192,
    disableReasoning: false,
  },
  longformContent: {
    temperature: 0.7,
    maxOutputTokens: 16_384,
    disableReasoning: true,
  },
  faithfulEdit: {
    temperature: 0.5,
    maxOutputTokens: 16_384,
  },
  deterministicUtility: {
    temperature: 0.2,
    maxOutputTokens: 8192,
  },
};

export const DEFAULT_LLM_GENERATION_SETTINGS: ILlmGenerationRuntimeSettings = {
  // Provider request deadline. Production ran at 540 s (the Firebase function
  // deadline) before the settings screen was removed, so long generations keep
  // that room.
  requestTimeoutMs: 540_000,
  maxOutputTokens: 16_384,
  temperature: 0.4,
  topK: 40,
  topP: 0.95,
  disableReasoning: false,
};

/** Merge a profile's code seed onto the global defaults (profile → global). */
export function resolveLlmGenerationProfileSettings(
  globalSettings: ILlmGenerationRuntimeSettings,
  profileId: LlmGenerationProfileId,
): ILlmGenerationRuntimeSettings {
  const seedProfile = DEFAULT_LLM_GENERATION_PROFILES[profileId];

  const merged: ILlmGenerationRuntimeSettings = {
    requestTimeoutMs: globalSettings.requestTimeoutMs,
    maxOutputTokens:
      seedProfile.maxOutputTokens ?? globalSettings.maxOutputTokens,
    temperature: seedProfile.temperature ?? globalSettings.temperature,
    topK: seedProfile.topK ?? globalSettings.topK,
    topP: seedProfile.topP ?? globalSettings.topP,
    disableReasoning:
      seedProfile.disableReasoning ?? globalSettings.disableReasoning,
  };

  const thinkingBudget =
    seedProfile.thinkingBudget ?? globalSettings.thinkingBudget;
  if (thinkingBudget !== undefined) {
    merged.thinkingBudget = thinkingBudget;
  }

  return merged;
}

/**
 * Resolve a generation step's settings from code: step seed → global, or, with
 * only a profile, profile seed → global. A step wins over a profile.
 */
export function resolveLlmGenerationFlowRuntimeSettings(
  globalSettings: ILlmGenerationRuntimeSettings,
  options: {
    profileId?: LlmGenerationProfileId;
    flowId?: LlmGenerationFlowId;
  },
): ILlmGenerationRuntimeSettings {
  if (options.flowId) {
    return applyLlmGenerationFlowOverrides(globalSettings, options.flowId);
  }

  if (options.profileId) {
    return resolveLlmGenerationProfileSettings(
      globalSettings,
      options.profileId,
    );
  }

  return { ...globalSettings };
}
