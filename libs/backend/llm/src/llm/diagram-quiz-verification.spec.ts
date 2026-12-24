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

  it('does not refine on an invented distractor excerpt', () => {
    expect(() => verify({
      ...response,
      distractorIssues: [{ option: 'B', excerpt: 'FIN', reason: 'Irrelevant operation.' }],
    })).toThrow('outside the flagged diagram');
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
