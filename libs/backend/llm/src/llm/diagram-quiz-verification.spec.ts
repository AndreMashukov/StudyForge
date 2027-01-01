import { describe, expect, it } from 'vitest';
import { selectDiagramQuizSourcePassages } from './diagram-quiz-source-passages';
import { verifyDiagramQuizCriticResponse } from './diagram-quiz-verification';

const source =
  'Graph memory uses approximately 990 context tokens per question.';
const question = {
  question: 'Which diagram shows graph memory token cost?',
  diagrams: ['990 tokens', '330 tokens', '480 tokens', '26400 tokens'],
  correctAnswer: 0,
};
const response = {
  questionId: 'quiz_item_1',
  options: {
    A: 'supported',
    B: 'contradicted',
    C: 'contradicted',
    D: 'contradicted',
  },
  sourceQuote: source,
  sourceSupport: 'explicit',
  distractorIssues: [] as { option: string; excerpt: string; reason: string }[],
};

function verify(item: typeof response & { issue?: string | null; inference?: string }) {
  return verifyDiagramQuizCriticResponse(
    JSON.stringify({ items: [item] }),
    source,
    [question],
  );
}

describe('diagram quiz verification', () => {
  it('accepts a uniquely supported key with a source citation', () => {
    expect(verify(response)).toMatchObject({
      overallVerdict: 'pass',
      items: [{ severity: 'ok' }],
    });
  });

  it.each([
    { ...response, options: { ...response.options, B: 'supported' } },
    { ...response, options: { ...response.options, D: 'unclear' } },
    {
      ...response,
      options: { ...response.options, A: 'contradicted', B: 'supported' },
    },
    { ...response, sourceQuote: 'Invented source quotation.' },
  ])('rejects ambiguous, ungrounded or miskeyed results', (item) => {
    expect(verify(item)).toMatchObject({
      overallVerdict: 'revise',
      items: [{ severity: 'blocker' }],
    });
  });

  it('rejects missing, duplicate or misidentified question results', () => {
    expect(() => verify({ ...response, questionId: 'quiz_item_2' })).toThrow(
      'unexpected question ID',
    );
    for (const items of [[], [response, response]]) {
      expect(() =>
        verifyDiagramQuizCriticResponse(JSON.stringify({ items }), source, [
          question,
        ]),
      ).toThrow('one result per');
    }
  });

  it('routes obvious TCP distractors to refinement even with a correctly identified key', () => {
    const result = verifyDiagramQuizCriticResponse(JSON.stringify({ items: [{
      ...response,
      distractorIssues: [{ option: 'B', excerpt: 'FIN', reason: 'FIN belongs to teardown, not a zero-window probe.' }],
    }] }), source, [{
      ...question, question: 'Which diagram shows a zero-window probe?', diagrams: ['window probe', 'FIN', 'receive probe', 'advertise zero'],
    }]);
    expect(result).toMatchObject({
      overallVerdict: 'revise',
      items: [{ severity: 'blocker', issues: [expect.stringContaining('FIN belongs to teardown')] }],
    });
  });

  it.each([
    ['is not in the diagram', 'FIN'],
    ['is too short to check', '33'],
    ['is empty', ''],
    ['is very long', 'FIN '.repeat(200)],
  ])('drops only the distractor finding whose excerpt %s', (_case, excerpt) => {
    const invented = { option: 'B', excerpt, reason: 'Irrelevant operation.' };
    expect(verify({ ...response, distractorIssues: [invented] })).toMatchObject({
      overallVerdict: 'pass',
      items: [{ severity: 'ok', issues: [] }],
    });

    const quoted = { option: 'C', excerpt: '480 tokens', reason: 'Contradicts the question.' };
    const result = verify({ ...response, distractorIssues: [invented, quoted] });
    expect(result.overallVerdict).toBe('revise');
    expect(result.items[0].issues).toEqual([
      expect.stringMatching(/^Option C .*Contradicts the question/),
    ]);
  });

  it('ignores stray backslashes in a distractor excerpt', () => {
    const result = verifyDiagramQuizCriticResponse(JSON.stringify({ items: [{
      ...response,
      distractorIssues: [{ option: 'B', excerpt: 'Gap[\\"330 tokens\\"]', reason: 'Irrelevant operation.' }],
    }] }), source, [{
      ...question, diagrams: ['990 tokens', 'Cost --> Gap["330 tokens"]', '480 tokens', '26400 tokens'],
    }]);
    expect(result.items[0].issues).toEqual([expect.stringContaining('Irrelevant operation')]);
  });

  it('requires a source-backed explanation for an inference and rejects unsupported answers', () => {
    expect(verify({ ...response, sourceSupport: 'inferred', inference: 'The benchmark table gives the per-question cost.' }).overallVerdict)
      .toBe('pass');
    expect(verify({ ...response, sourceSupport: 'inferred' }).overallVerdict).toBe('revise');
    expect(verify({ ...response, sourceSupport: 'unsupported' }).overallVerdict).toBe('revise');
  });

  it('accepts null notes and truncates long notes on real findings', () => {
    expect(verify({ ...response, issue: null }).overallVerdict).toBe('pass');
    const note = 'word '.repeat(150);
    const result = verify({
      ...response,
      options: { ...response.options, B: 'unclear' },
      issue: note,
    });
    expect(result.items[0].issues[1]).toHaveLength(400);
    expect(() => verify({
      ...response, options: { ...response.options, B: 'unknown' }, issue: null,
    })).toThrow();
  });

  it('validates source quotes containing inline code and escaped quotes', () => {
    const sourceQuote = 'Set `{"graph": "enabled"}` in the configuration file.';
    const raw = JSON.stringify({ items: [{ ...response, sourceQuote }] });
    for (const content of [raw, '```json\n' + raw + '\n```']) {
      expect(verifyDiagramQuizCriticResponse(content, sourceQuote, [question]).overallVerdict).toBe('pass');
    }
    expect(verifyDiagramQuizCriticResponse(raw, 'Set an unrelated value in the file.', [question]).overallVerdict)
      .toBe('revise');
    expect(verify({ ...response, sourceQuote: 'Graph' }).overallVerdict).toBe('revise');
  });

  describe('quotes from a lesson sent as separate passages', () => {
    const filler = (count: number) => 'Lorem ipsum. '.repeat(count).trim();
    const costs =
      'Graph memory uses approximately 990 context tokens per question. Vector search uses about 330 tokens per question but loses relations. A running summary uses about 480 tokens per question and forgets details. Sending the whole history uses 26400 tokens per question.';
    const lesson = [
      filler(53),
      costs,
      'The benchmark ran in May (2026) . Costs exclude the indexing step.',
      'A longer context window does not guarantee better answers.',
      'The agent waits for the reply… then it retries the request.',
      '图检索会返回实体之间的关系。老师说：“它并不适合每一个问题。”向量检索只返回相似的段落。',
      'Der Agent speichert den Verlauf nicht automatisch im Archiv.',
      filler(180),
    ].join(' ');
    const verdict = (sourceQuote: string) =>
      verifyDiagramQuizCriticResponse(
        JSON.stringify({ items: [{ ...response, sourceQuote }] }),
        lesson,
        [question],
      ).overallVerdict;

    it.each([
      [
        'drops the space HTML conversion leaves before punctuation',
        'The benchmark ran in May (2026). Costs exclude the indexing step.',
      ],
      ['runs across two passages', costs],
      [
        "contains the lesson's own ellipsis",
        'The agent waits for the reply... then it retries the request.',
      ],
      [
        'leaves out a whole sentence in Chinese',
        '图检索会返回实体之间的关系。……向量检索只返回相似的段落。',
      ],
      [
        'leaves out whole sentences',
        'Graph memory uses approximately 990 context tokens per question. ... Sending the whole history uses 26400 tokens per question.',
      ],
      [
        'leaves out the end of a sentence',
        'A running summary uses about 480 tokens ... Sending the whole history uses 26400 tokens per question.',
      ],
    ])('accepts a quote that %s', (_case, quote) => {
      const passages = selectDiagramQuizSourcePassages(
        lesson,
        [question.question, ...question.diagrams].join(' '),
      );
      expect(passages.some((passage) => passage.includes(quote))).toBe(false);
      expect(verdict(quote)).toBe('pass');
    });

    it.each([
      [
        'changes a number',
        'The benchmark ran in May (2025). Costs exclude the indexing step.',
      ],
      [
        'leaves out a "not"',
        'A longer context window does ... guarantee better answers.',
      ],
      [
        'leaves out a "not" in Chinese',
        '图检索会返回实体之间的关系。老师说：“它……适合每一个问题。”向量检索只返回相似的段落。',
      ],
      [
        'leaves out a "not" in German',
        'Der Agent speichert den Verlauf ... automatisch im Archiv.',
      ],
      [
        'leaves out a "but"',
        'Vector search uses about 330 tokens per question ... Sending the whole history uses 26400 tokens per question.',
      ],
    ])('rejects a quote that %s', (_case, quote) => {
      expect(verdict(quote)).toBe('revise');
    });
  });

  it.each([
    ['叶绿体通过光合作用产生氧气。', '哪张图显示植物的光合作用？'],
    ['検索エンジンはクローラーでウェブページを収集する。', 'どの図がクローラーで情報を集める工程を示すか？'],
  ])('finds later passages in unspaced source text', (passage, query) => {
    const document = '背景知識。'.repeat(1300) + passage;
    expect(selectDiagramQuizSourcePassages(document, query).join(' ')).toContain(passage);
  });

  it('provides a longer source excerpt if all passage scores are zero', () => {
    const document = 'Background only. '.repeat(700);
    const [passage] = selectDiagramQuizSourcePassages(document, 'xylophone');
    expect(document.startsWith(passage)).toBe(true);
    expect(passage.length).toBeGreaterThan(2700);
  });

  it('selects excerpts beyond the opening of a long source without splitting Unicode pairs', () => {
    const text = `${'🚀'.repeat(1200)}${'Irrelevant opener. '.repeat(850)}${source}`;
    const passages = selectDiagramQuizSourcePassages(text, question.question);
    expect(passages.some((passage) => passage.includes(source))).toBe(true);
    for (const passage of passages) {
      expect(text).toContain(passage);
      expect(passage).not.toMatch(
        /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/,
      );
    }
  });
});
