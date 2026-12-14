import { describe, expect, it } from 'vitest';
import { validateInlineAnnotationOutput } from './inline-annotation-validator';

const RULE = {
  name: 'Mandarin Text Transform',
  content: [
    'Annotate each Chinese word on the same line.',
    '',
    '```inline-annotation',
    '45岁 [sìshíwǔ suì - 45-year-old] 男子 [nánzǐ - man]',
    '```',
  ].join('\n'),
};

describe('validateInlineAnnotationOutput', () => {
  it('accepts inline annotations on the same line', () => {
    const html =
      '<p>45岁 [sìshíwǔ suì - 45-year-old] 男子 [nánzǐ - man] 到 [dào - went to] group。</p>';
    expect(validateInlineAnnotationOutput(html, [RULE])).toHaveLength(0);
  });

  it('accepts code blocks without annotations', () => {
    const html = [
      '<p>函式 [hán shì - function]</p>',
      '<pre><code class="language-python">foo = does not exist * 5</code></pre>',
    ].join('');
    expect(validateInlineAnnotationOutput(html, [RULE])).toHaveLength(0);
  });

  it('rejects ruby annotations', () => {
    const html = '<p><ruby>男子<rt>nánzǐ - man</rt></ruby></p>';
    const findings = validateInlineAnnotationOutput(html, [RULE]);
    expect(findings.some((finding) => finding.code === 'INLINE_ANNOTATION_RUBY')).toBe(
      true,
    );
  });

  it('rejects a pinyin line above the Chinese', () => {
    const html = '<p>nán zǐ<br>男子</p>';
    const findings = validateInlineAnnotationOutput(html, [RULE]);
    expect(
      findings.some((finding) => finding.code === 'INLINE_ANNOTATION_PINYIN_LINE'),
    ).toBe(true);
    expect(
      findings.some((finding) => finding.code === 'INLINE_ANNOTATION_MISSING'),
    ).toBe(true);
  });

  it('rejects the bracket-first parenthesis shape', () => {
    const html = '<p>[你好] (nǐ hǎo, hello)</p>';
    const findings = validateInlineAnnotationOutput(html, [RULE]);
    expect(
      findings.some((finding) => finding.code === 'INLINE_ANNOTATION_MISSING'),
    ).toBe(true);
  });

  it('skips validation when the rule has no inline-annotation fence', () => {
    const html = '<p><ruby>男子<rt>nánzǐ</rt></ruby></p>';
    expect(
      validateInlineAnnotationOutput(html, [
        { name: 'Other', content: 'Annotate every Chinese word with pinyin.' },
      ]),
    ).toHaveLength(0);
  });
});
