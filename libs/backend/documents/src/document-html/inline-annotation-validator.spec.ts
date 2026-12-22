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

  it.each([
    '“的”字结构 [de zì jié gòu - de-structure]',
    '“把”字句 [bǎ zì jù - ba-construction]',
    '以 [yǐ - with] “因为” [yīn wèi - because] 或 [huò - or] “但” [dàn - but]',
    '「把」 [bǎ - disposal marker]',
    '&quot;因为&quot; [yīn wèi - because]',
  ])('accepts an inline annotation for a quoted word or phrase: %s', (content) => {
    expect(validateInlineAnnotationOutput(`<p>${content}</p>`, [RULE])).toHaveLength(0);
  });

  it.each([
    '“的”字结构',
    '“因为” [yīn wèi]',
    '“因为” “但” [dàn - but]',
    '| 把 | --> | Object | --> | Verb Phrase |',
  ])('still rejects missing annotations in quoted phrases and schemas: %s', (content) => {
    expect(validateInlineAnnotationOutput(`<p>${content}</p>`, [RULE])).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'INLINE_ANNOTATION_MISSING' })]),
    );
  });

  it.each([
    '<pre><code class="language-python">',
    '<pre><code>',
    '<pre class="language-python">\n<code>',
  ])('leaves Chinese comments in explicit code blocks unchanged: %s', (opening) => {
    const html = [
      '<p>函式 [hán shì - function]</p>',
      opening,
      'found = True # 範疇錯了\nnonlocal found # 新增的',
      '</code></pre>',
      '<p>變數 [biàn shù - variable]</p>',
    ].join('');
    expect(validateInlineAnnotationOutput(html, [RULE])).toHaveLength(0);
  });

  it('still validates surrounding prose and preformatted text without a code element', () => {
    const html = [
      '<p>函式</p>',
      '<pre><code>found = True # 範疇錯了</code></pre>',
      '<pre>語法圖</pre>',
      '<p>變數</p>',
    ].join('');
    expect(validateInlineAnnotationOutput(html, [RULE])).toEqual([
      expect.objectContaining({ code: 'INLINE_ANNOTATION_MISSING', pathOrSnippet: '函式' }),
      expect.objectContaining({ code: 'INLINE_ANNOTATION_MISSING', pathOrSnippet: '語法圖' }),
      expect.objectContaining({ code: 'INLINE_ANNOTATION_MISSING', pathOrSnippet: '變數' }),
    ]);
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
