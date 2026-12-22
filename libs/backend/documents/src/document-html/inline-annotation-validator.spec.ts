import { describe, expect, it } from 'vitest';
import { findInlineAnnotationRepairTargets, validateInlineAnnotationOutput } from './inline-annotation-validator';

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

const POEM_RULE = {
  name: 'Closing Poem',
  content: [
    '## 結語詩 (Closing Poem)',
    '<poem line 1 in traditional Chinese characters>',
    '<poem line 1 in pinyin>',
    '<poem line 1 in English translation>',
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

  it.each([
    '<h2>結語詩 [jié yǔ shī - Closing Poem]</h2>',
    '<h2>結語 [jié yǔ - closing words] 詩 [shī - poem]</h2>',
    '<h3>Closing Poem (Traditional Chinese)</h3>',
    '## 结语诗 (Closing Poem)\n',
  ])('accepts explicitly requested separate pinyin lines inside the closing poem: %s', (heading) => {
    const html = `<p>函式 [hán shì - function]</p>\n${heading}<p>春風吹柳<br>Chūn fēng chuī liǔ<br>Spring breeze brushes the willow.</p>`;
    expect(validateInlineAnnotationOutput(html, [RULE, POEM_RULE])).toHaveLength(0);
    expect(validateInlineAnnotationOutput(html, [RULE]).length).toBeGreaterThan(0);
  });

  it('still enforces annotations outside the requested poem section', () => {
    const html = '<p>函式</p><h2>結語詩 (Closing Poem)</h2><p>春風吹柳<br>Chūn fēng chuī liǔ</p><h2>More grammar</h2><p>變數</p>';
    expect(validateInlineAnnotationOutput(html, [RULE, POEM_RULE])).toEqual([
      expect.objectContaining({ code: 'INLINE_ANNOTATION_MISSING', pathOrSnippet: '函式' }),
      expect.objectContaining({ code: 'INLINE_ANNOTATION_MISSING', pathOrSnippet: '變數' }),
    ]);
  });

  it('provides context around a missing token far into a long paragraph', () => {
    const html = `<p>${'函式 [hán shì - function] '.repeat(12)}（helper class）中。這樣 [zhè yàng - this way]</p>`;
    const findings = validateInlineAnnotationOutput(html, [RULE]);
    expect(findings).toHaveLength(1);
    expect(findings[0].pathOrSnippet).toContain('（helper class）中。');
    const targets = findInlineAnnotationRepairTargets(html, [RULE]);
    expect(targets).toEqual([expect.objectContaining({ token: '中', insertAt: html.indexOf('中。') + 1 })]);
  });

  it('keeps exact insertion offsets through tags, entities, and excluded regions', () => {
    const html = '<pre><code>中文</code></pre><p>&quot;把&quot; &amp; <strong>函</strong>式。</p><h2>結語詩 (Closing Poem)</h2><p>中文<br>zhōng wén</p><h2>More rules</h2><p>變數</p>';
    const targets = findInlineAnnotationRepairTargets(html, [RULE, POEM_RULE]);
    expect(targets.map(({ token, insertAt }) => ({ token, insertAt }))).toEqual([
      { token: '把', insertAt: html.indexOf('把&quot;') + '把&quot;'.length },
      { token: '函式', insertAt: html.indexOf('式。') + 1 },
      { token: '變數', insertAt: html.indexOf('變數') + '變數'.length },
    ]);
  });

  it('does not waive annotation requirements for an incidental mention of a closing poem', () => {
    const html = '<p>Closing Poem</p><p>函式</p><p>hán shì</p>';
    expect(validateInlineAnnotationOutput(html, [RULE, POEM_RULE]).map((finding) => finding.code)).toEqual([
      'INLINE_ANNOTATION_MISSING',
      'INLINE_ANNOTATION_PINYIN_LINE',
    ]);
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
