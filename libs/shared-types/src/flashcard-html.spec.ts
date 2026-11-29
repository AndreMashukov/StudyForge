import { describe, expect, it } from 'vitest';
import {
  flashcardTextToHtml,
  parseFlashcardHtml,
  resolveFlashcardHtml,
} from './flashcard-html';

describe('resolveFlashcardHtml', () => {
  it('prefers the HTML field', () => {
    expect(resolveFlashcardHtml('<p>Hi</p>', 'plain')).toBe('<p>Hi</p>');
  });

  it('converts plain text when there is no HTML', () => {
    expect(resolveFlashcardHtml(undefined, 'a < b\nnext\n\npara')).toBe(
      '<p>a &lt; b<br />next</p><p>para</p>',
    );
    expect(resolveFlashcardHtml('  ', '')).toBe('');
  });

  it('keeps flashcardTextToHtml empty for blank text', () => {
    expect(flashcardTextToHtml('   ')).toBe('');
  });
});

describe('parseFlashcardHtml', () => {
  it('parses paragraphs with inline formatting and collapses whitespace', () => {
    expect(
      parseFlashcardHtml(
        '<p>\n  A <strong>bold</strong>  and <em>italic</em> <code>x()</code>\n</p>',
      ),
    ).toEqual([
      {
        kind: 'text',
        tag: 'p',
        classes: [],
        spans: [
          { text: 'A ' },
          { text: 'bold', bold: true },
          { text: ' and ' },
          { text: 'italic', italic: true },
          { text: ' ' },
          { text: 'x()', code: true },
        ],
      },
    ]);
  });

  it('wraps loose text in a text block and keeps line breaks', () => {
    expect(parseFlashcardHtml('Hello<br/> world')).toEqual([
      {
        kind: 'text',
        tag: 'span',
        classes: [],
        spans: [{ text: 'Hello' }, { text: '\n' }, { text: 'world' }],
      },
    ]);
  });

  it('keeps section classes and inline classes', () => {
    const [section] = parseFlashcardHtml(
      '<div class="fc-section fc-section-example"><div class="fc-heading">Example</div>' +
        '<p><span class="fc-cantonese">你好</span> <span class="fc-jyutping">nei5 hou2</span></p></div>',
    );
    expect(section).toEqual({
      kind: 'group',
      tag: 'div',
      classes: ['fc-section', 'fc-section-example'],
      children: [
        {
          kind: 'text',
          tag: 'div',
          classes: ['fc-heading'],
          spans: [{ text: 'Example' }],
        },
        {
          kind: 'text',
          tag: 'p',
          classes: [],
          spans: [
            { text: '你好', classes: ['fc-cantonese'] },
            { text: ' ' },
            { text: 'nei5 hou2', classes: ['fc-jyutping'] },
          ],
        },
      ],
    });
  });

  it('parses lists, code blocks and tables', () => {
    const blocks = parseFlashcardHtml(
      '<ol><li>One</li><li><p>Two</p><ul><li>Nested</li></ul></li></ol>' +
        '<pre><code class="language-Python">print(1)\n</code></pre>' +
        '<table><thead><tr><th>A</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table>',
    );
    expect(blocks[0]).toMatchObject({
      kind: 'list',
      ordered: true,
      items: [
        { children: [{ kind: 'text', spans: [{ text: 'One' }] }] },
        {
          children: [
            { kind: 'text', tag: 'p' },
            { kind: 'list', ordered: false },
          ],
        },
      ],
    });
    expect(blocks[1]).toEqual({
      kind: 'code',
      code: 'print(1)',
      language: 'python',
    });
    expect(blocks[2]).toEqual({
      kind: 'table',
      rows: [
        [{ header: true, spans: [{ text: 'A' }] }],
        [{ header: false, spans: [{ text: '1' }] }],
      ],
    });
  });

  it('parses details with summary and open state', () => {
    expect(
      parseFlashcardHtml(
        '<details open><summary>Python example</summary><p>Body</p></details>',
      ),
    ).toEqual([
      {
        kind: 'details',
        classes: [],
        open: true,
        summary: [{ text: 'Python example' }],
        children: [
          { kind: 'text', tag: 'p', classes: [], spans: [{ text: 'Body' }] },
        ],
      },
    ]);
  });

  it('drops scripts, styles and empty markup', () => {
    expect(
      parseFlashcardHtml('<script>alert(1)</script><p>  </p><style>p{}</style>'),
    ).toEqual([]);
    expect(parseFlashcardHtml('')).toEqual([]);
  });
});
