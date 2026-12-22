import { describe, expect, it } from 'vitest';
import { buildSealedHtmlOutputContract } from './document-contract';
import {
  extractInlineAnnotationSample,
  rulesTextRequiresSeparateClosingPoemLines,
  resolveSealedInlineAnnotationContractLines,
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

  it('scopes the inline format outside an explicitly requested separately formatted closing poem', () => {
    const poemRules = `${rules}\n## 結語詩 (Closing Poem)\n<poem line 1 in traditional Chinese characters>\n<poem line 1 in pinyin>\n<poem line 1 in English translation>`;
    expect(rulesTextRequiresSeparateClosingPoemLines(poemRules)).toBe(true);
    expect(rulesTextRequiresSeparateClosingPoemLines(`${rules}\nAppend a closing poem with inline annotations.`)).toBe(false);
    expect(rulesTextRequiresSeparateClosingPoemLines(`${rules}\nAppend a closing poem. Do not use separate Chinese, pinyin, and English lines.`)).toBe(false);
    const contract = buildSealedHtmlOutputContract(poemRules);
    for (const line of resolveSealedInlineAnnotationContractLines(poemRules)) {
      expect(contract).toContain(line);
    }
    expect(contract).toContain('Use the requested separate Chinese, pinyin, and English lines in the Closing Poem section');
    expect(contract).not.toContain('replace the separate pronunciation and translation lines');
  });
});
