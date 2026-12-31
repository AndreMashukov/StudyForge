import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createGoldenReviewer,
  reviewGoldenQuiz,
  ReviewerRefusedError,
  type IGoldenQuestion,
} from './golden-reviewer';

const question = (questionIndex: number): IGoldenQuestion => ({
  caseId: `quiz-${questionIndex + 1}`,
  questionIndex,
  question: {
    question: `Question ${questionIndex + 1}?`,
    diagrams: ['A', 'B', 'C', 'D'],
    correctAnswer: 0,
  },
  lesson: 'The client sends a SYN segment first.',
  instructions: '',
});
const quiz = { key: 'quiz', questions: [question(0), question(1)] };

interface IAskedItem {
  questionId: string;
  stem: string;
}

/** Each request gets the rows that `reply` returns, or its response. Costs a cent. */
function stubChatModel(
  reply: (items: IAskedItem[], request: number) => object[] | Response,
) {
  const asked: string[][] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (_url, init) => {
      const { messages } = JSON.parse(String(init?.body));
      const { items }: { items: IAskedItem[] } = JSON.parse(
        messages[1].content,
      );
      asked.push(items.map(({ stem }) => stem));
      const rows = reply(items, asked.length);
      return rows instanceof Response
        ? rows
        : Response.json({
            choices: [
              { message: { content: JSON.stringify({ items: rows }) } },
            ],
            usage: { cost: 0.01 },
          });
    }),
  );
  return asked;
}

const judge = ({ questionId }: IAskedItem, verdict: string) => ({
  questionId,
  grounding: { support: 'unclear' },
  checks: Object.fromEntries(
    [
      'source_grounding',
      'unique_answer',
      'distractor_quality',
      'visual_clues',
      'instruction_adherence',
      'hint_quality',
      'pedagogical_quality',
    ].map((check) => [check, verdict]),
  ),
});

async function review() {
  const reviewer = createGoldenReviewer({
    apiKey: 'key',
    model: 'some/chat-model',
    isDecisionModel: false,
  });
  const settled = reviewGoldenQuiz(quiz, reviewer, () => undefined).then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  await vi.runAllTimersAsync();
  const result = await settled;
  if ('error' in result) throw result.error;
  return result.value;
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('reviewGoldenQuiz with a chat model', () => {
  it('does not take an empty reply for inconclusive verdicts', async () => {
    const asked = stubChatModel(() => []);
    const { answers, problem, costUsd } = await review();
    expect(answers).toEqual([]);
    expect(problem).toBe('2 of 2 questions were left unanswered');
    // Four attempts, each with the reviewer's own second look.
    expect(asked).toHaveLength(8);
    expect(costUsd).toBeCloseTo(0.08);
  });

  it('asks again about the missing question only, and keeps the other answer', async () => {
    const asked = stubChatModel((items, request) =>
      items
        .filter(({ stem }) => stem === 'Question 1?' || request > 2)
        .map((item) => judge(item, 'pass')),
    );
    const { answers, problem } = await review();
    expect(answers.map(({ caseId }) => caseId)).toEqual(['quiz-1', 'quiz-2']);
    expect(answers[1].checks.pedagogical_quality).toBe('pass');
    expect(problem).toBeUndefined();
    expect(asked[0]).toEqual(['Question 1?', 'Question 2?']);
    expect(asked[2]).toEqual(['Question 2?']);
  });

  it('leaves out only the question that stays unanswered', async () => {
    stubChatModel((items) =>
      items
        .filter(({ stem }) => stem === 'Question 1?')
        .map((item) => judge(item, 'pass')),
    );
    const { answers, problem } = await review();
    expect(answers.map(({ caseId }) => caseId)).toEqual(['quiz-1']);
    expect(problem).toBe('1 of 2 questions were left unanswered');
  });

  it('counts an inconclusive verdict as an answer', async () => {
    const asked = stubChatModel((items) =>
      items.map((item) => judge(item, 'unclear')),
    );
    const { answers, problem } = await review();
    expect(answers).toHaveLength(2);
    expect(answers[0].checks.unique_answer).toBe('unclear');
    expect(problem).toBeUndefined();
    expect(asked).toHaveLength(2);
  });

  it('keeps what was answered when the rest is refused', async () => {
    stubChatModel((items, request) =>
      request > 2
        ? new Response('', { status: 400 })
        : items
            .filter(({ stem }) => stem === 'Question 1?')
            .map((item) => judge(item, 'pass')),
    );
    const { answers, problem } = await review();
    expect(answers).toHaveLength(1);
    expect(problem).toContain('HTTP 400');
    stubChatModel(() => new Response('', { status: 400 }));
    await expect(review()).rejects.toThrow(ReviewerRefusedError);
  });
});
