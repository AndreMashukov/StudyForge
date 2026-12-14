import { describe, expect, it } from 'vitest';
import { buildSealedHtmlOutputContract } from './document-contract';
import {
  extractInlineAnnotationSample,
  rulesTextRequiresInlineAnnotation,
  SEALED_INLINE_ANNOTATION_CONTRACT_LINES,
} from './inline-annotation-contract';

const rules = [
  'Annotate each Chinese word on the same line.',
  '',
  '```inline-annotation',
  '45岁 [sìshíwǔ suì - 45-year-old] 男子 [nánzǐ - man]',
  '```',
].join('\n');

describe('inline-annotation-contract', () => {
  it('detects an inline-annotation fence', () => {
    expect(rulesTextRequiresInlineAnnotation(rules)).toBe(true);
    expect(extractInlineAnnotationSample(rules)).toBe(
      '45岁 [sìshíwǔ suì - 45-year-old] 男子 [nánzǐ - man]',
    );
  });

  it('ignores rules that do not use the fence', () => {
    expect(rulesTextRequiresInlineAnnotation('Annotate every Chinese word.')).toBe(
      false,
    );
    expect(extractInlineAnnotationSample('Annotate every Chinese word.')).toBeNull();
  });

  it('adds the inline annotation lines to the sealed HTML contract', () => {
    const contract = buildSealedHtmlOutputContract(rules);
    for (const line of SEALED_INLINE_ANNOTATION_CONTRACT_LINES) {
      expect(contract).toContain(line);
    }
  });

  it('leaves the sealed contract unchanged when the fence is absent', () => {
    expect(buildSealedHtmlOutputContract('Use headings.')).toBe(
      buildSealedHtmlOutputContract(),
    );
  });
});
