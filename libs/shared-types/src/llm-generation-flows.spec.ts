import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LLM_GENERATION_PROFILES,
  DEFAULT_LLM_GENERATION_SETTINGS,
  resolveLlmGenerationFlowRuntimeSettings,
} from './index';
import {
  applyLlmGenerationFlowOverrides,
  DEFAULT_LLM_GENERATION_FLOWS,
  LLM_GENERATION_FLOW_IDS,
} from './llm-generation-flows';

describe('applyLlmGenerationFlowOverrides', () => {
  it('applies step seed values over global', () => {
    const base = {
      ...DEFAULT_LLM_GENERATION_SETTINGS,
      maxOutputTokens: 1000,
      temperature: 0.9,
    };
    const resolved = applyLlmGenerationFlowOverrides(base, 'sequenceQuiz');
    expect(resolved.maxOutputTokens).toBe(
      DEFAULT_LLM_GENERATION_FLOWS.sequenceQuiz.maxOutputTokens,
    );
    expect(resolved.temperature).toBe(
      DEFAULT_LLM_GENERATION_FLOWS.sequenceQuiz.temperature,
    );
  });

  it('keeps the global timeout, which steps never set', () => {
    const resolved = applyLlmGenerationFlowOverrides(
      { ...DEFAULT_LLM_GENERATION_SETTINGS, requestTimeoutMs: 77_000 },
      'matchQuiz',
    );
    expect(resolved.requestTimeoutMs).toBe(77_000);
  });

  it('seeds every step id', () => {
    for (const id of LLM_GENERATION_FLOW_IDS) {
      expect(DEFAULT_LLM_GENERATION_FLOWS[id].maxOutputTokens).toBeGreaterThan(
        0,
      );
    }
  });
});

describe('resolveLlmGenerationFlowRuntimeSettings', () => {
  it('gives screenshot reviews room to return a verdict without reasoning consuming the budget', () => {
    const resolved = resolveLlmGenerationFlowRuntimeSettings(
      DEFAULT_LLM_GENERATION_SETTINGS,
      { flowId: 'screenshot.compliance' },
    );
    expect(resolved.maxOutputTokens).toBeGreaterThanOrEqual(8192);
    expect(resolved.disableReasoning).toBe(true);
  });

  it('resolves step → global without using profiles', () => {
    const resolved = resolveLlmGenerationFlowRuntimeSettings(
      {
        ...DEFAULT_LLM_GENERATION_SETTINGS,
        maxOutputTokens: 1000,
        temperature: 0.9,
      },
      {
        profileId: 'structuredArtifact',
        flowId: 'flashcards.languageClassify',
      },
    );
    expect(resolved.maxOutputTokens).toBe(1024);
    expect(resolved.temperature).toBe(0.1);
    expect(resolved.disableReasoning).toBe(true);
  });

  it('resolves profile → global when no step is given', () => {
    const resolved = resolveLlmGenerationFlowRuntimeSettings(
      { ...DEFAULT_LLM_GENERATION_SETTINGS, temperature: 0.9, topK: 12 },
      { profileId: 'explanatoryChat' },
    );
    expect(resolved.temperature).toBe(
      DEFAULT_LLM_GENERATION_PROFILES.explanatoryChat.temperature,
    );
    expect(resolved.topK).toBe(12);
  });

  it('falls back to the global defaults with neither step nor profile', () => {
    expect(
      resolveLlmGenerationFlowRuntimeSettings(
        DEFAULT_LLM_GENERATION_SETTINGS,
        {},
      ),
    ).toEqual(DEFAULT_LLM_GENERATION_SETTINGS);
  });
});
