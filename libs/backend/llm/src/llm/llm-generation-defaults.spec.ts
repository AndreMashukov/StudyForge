import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_LLM_GENERATION_FLOWS } from '@shared-types';
import {
  DEFAULT_LLM_GENERATION_PROFILES,
  DEFAULT_LLM_GENERATION_SETTINGS,
} from '@shared-types/llm-generation-settings';

// Generation settings are code only (ADR 022). If this module ever reads
// Firestore again, every call below throws.
vi.mock('firebase-admin', () => ({
  firestore: () => {
    throw new Error('generation settings must not be read from Firestore');
  },
}));

import { applyLlmGenerationDefaults } from './llm-generation-defaults';

describe('applyLlmGenerationDefaults', () => {
  it('uses the step seed when a step is given', () => {
    const config = applyLlmGenerationDefaults(
      { model: 'm' },
      { flow: 'sequenceQuiz' },
    );
    expect(config.maxOutputTokens).toBe(
      DEFAULT_LLM_GENERATION_FLOWS.sequenceQuiz.maxOutputTokens,
    );
    expect(config.temperature).toBe(
      DEFAULT_LLM_GENERATION_FLOWS.sequenceQuiz.temperature,
    );
    expect(config.disableReasoning).toBe(
      DEFAULT_LLM_GENERATION_FLOWS.sequenceQuiz.disableReasoning,
    );
    expect(config.model).toBe('m');
  });

  it('uses the profile seed when only a profile is given', () => {
    const config = applyLlmGenerationDefaults(
      { model: 'm' },
      { profile: 'explanatoryChat' },
    );
    expect(config.temperature).toBe(
      DEFAULT_LLM_GENERATION_PROFILES.explanatoryChat.temperature,
    );
    expect(config.maxOutputTokens).toBe(
      DEFAULT_LLM_GENERATION_PROFILES.explanatoryChat.maxOutputTokens,
    );
  });

  it('prefers the step over the profile', () => {
    const config = applyLlmGenerationDefaults(
      { model: 'm' },
      { profile: 'longformContent', flow: 'flashcards.languageClassify' },
    );
    expect(config.maxOutputTokens).toBe(1024);
  });

  it('keeps the 540 s provider deadline production ran with', () => {
    expect(applyLlmGenerationDefaults({ model: 'm' }).requestTimeoutMs).toBe(
      540_000,
    );
  });

  it('uses the global defaults with neither', () => {
    const config = applyLlmGenerationDefaults({ model: 'm' });
    expect(config.requestTimeoutMs).toBe(
      DEFAULT_LLM_GENERATION_SETTINGS.requestTimeoutMs,
    );
    expect(config.maxOutputTokens).toBe(
      DEFAULT_LLM_GENERATION_SETTINGS.maxOutputTokens,
    );
    expect(config.topK).toBe(DEFAULT_LLM_GENERATION_SETTINGS.topK);
    expect(config.thinkingBudget).toBeUndefined();
  });

  it('lets values the call site set win over the step', () => {
    const config = applyLlmGenerationDefaults(
      { model: 'm', temperature: 0.05, disableReasoning: false },
      { flow: 'sequenceQuiz' },
    );
    expect(config.temperature).toBe(0.05);
    expect(config.disableReasoning).toBe(false);
    expect(config.maxOutputTokens).toBe(
      DEFAULT_LLM_GENERATION_FLOWS.sequenceQuiz.maxOutputTokens,
    );
  });

  it('is synchronous', () => {
    expect(applyLlmGenerationDefaults({ model: 'm' })).not.toBeInstanceOf(
      Promise,
    );
  });
});
