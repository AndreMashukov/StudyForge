import { describe, expect, it } from 'vitest';
import {
  getProviderSupportedModalities,
  isLlmModality,
  normalizeSupportedModalities,
} from './index';

describe('isLlmModality', () => {
  it('accepts every modality including the provider-exclusive ones', () => {
    for (const modality of [
      'text',
      'vision',
      'image',
      'embedding',
      'decision',
      'speech',
      'transcription',
    ]) {
      expect(isLlmModality(modality)).toBe(true);
    }
  });

  it('rejects unknown values', () => {
    expect(isLlmModality('audio')).toBe(false);
    expect(isLlmModality(undefined)).toBe(false);
    expect(isLlmModality(1)).toBe(false);
  });
});

describe('getProviderSupportedModalities', () => {
  it('gives decision to OpenRouter only, speech and transcription to Gemini only', () => {
    expect(getProviderSupportedModalities('openrouter')).toContain('decision');
    expect(getProviderSupportedModalities('openrouter')).not.toContain(
      'speech',
    );
    expect(getProviderSupportedModalities('gemini')).toEqual([
      'text',
      'vision',
      'image',
      'embedding',
      'speech',
      'transcription',
    ]);
    for (const kind of ['minimax', 'together'] as const) {
      expect(getProviderSupportedModalities(kind)).toEqual([
        'text',
        'vision',
        'image',
        'embedding',
      ]);
    }
  });
});

describe('normalizeSupportedModalities', () => {
  it('adds decision to an OpenRouter connection saved before it existed', () => {
    expect(
      normalizeSupportedModalities(
        ['text', 'vision', 'image', 'embedding'],
        'openrouter',
      ),
    ).toEqual(['text', 'vision', 'image', 'embedding', 'decision']);
  });

  it('does not duplicate decision', () => {
    expect(
      normalizeSupportedModalities(['text', 'decision'], 'openrouter'),
    ).toEqual(['text', 'decision']);
  });

  it('drops decision and unknown entries for other providers', () => {
    expect(
      normalizeSupportedModalities(['text', 'decision', 'audio'], 'together'),
    ).toEqual(['text']);
  });

  it('falls back to the provider defaults', () => {
    expect(normalizeSupportedModalities(undefined, 'gemini')).toEqual([
      'text',
      'vision',
      'image',
      'embedding',
      'speech',
      'transcription',
    ]);
    expect(normalizeSupportedModalities([], 'openrouter')).toContain(
      'decision',
    );
  });

  it('adds speech and transcription to a Gemini connection saved before they existed', () => {
    expect(normalizeSupportedModalities(['text', 'image'], 'gemini')).toEqual([
      'text',
      'image',
      'speech',
      'transcription',
    ]);
    expect(normalizeSupportedModalities(['text', 'speech'], 'gemini')).toEqual([
      'text',
      'speech',
      'transcription',
    ]);
  });
});
