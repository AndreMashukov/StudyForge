import { afterEach, describe, expect, it, vi } from 'vitest';
import { isDecisionRubricModel } from '@shared-types/artifact-evaluations';
import { requestDiagramQuizDecisionRubric } from './diagram-quiz-decision-rubric';
import { buildDiagramQuizRubricItem } from './diagram-quiz-rubric';

const source =
  'The client sends a SYN segment. The server replies with SYN-ACK. The client finishes with an ACK.';
const question = {
  question: 'Which diagram shows the handshake?',
  diagrams: ['SYN', 'SYN-ACK', 'SYN → SYN-ACK → ACK', 'ACK'],
  correctAnswer: 2,
};
const hinted = buildDiagramQuizRubricItem(
  'tcp-1',
  0,
  { ...question, hint: 'Count the messages.' },
  source,
);
const unhinted = buildDiagramQuizRubricItem('tcp-2', 1, question, source);
const closing = buildDiagramQuizRubricItem(
  'tcp-4',
  1,
  { ...question, question: 'Which diagram shows the close?' },
  source,
);
/** The daily request limit, with room left unless a test says otherwise. */
const reserve = () =>
  vi.fn<(requests: number) => Promise<void>>().mockResolvedValue(undefined);

interface ISentRequest {
  model: string;
  state: { role: string; content: string }[];
  questions: Record<string, { type: string; instructions: string }>;
}

const stemOf = (request: ISentRequest): string =>
  JSON.parse(request.state[0].content).stem;

/** Answers every asked check, with the probability the test gives for it. */
function stubDecisions(
  answer: (check: string, sent: ISentRequest) => unknown = () => ({
    type: 'noul',
    noul: 0.1,
  }),
  refuses: (sent: ISentRequest) => boolean = () => false,
) {
  const sent: ISentRequest[] = [];
  const fetchMock = vi.fn<typeof fetch>(async (_url, init) => {
    const request: ISentRequest = JSON.parse(String(init?.body));
    sent.push(request);
    if (refuses(request)) return new Response('', { status: 429 });
    return Response.json({
      model: 'typesafe/jev-1.16-served',
      answers: Object.fromEntries(
        Object.keys(request.questions).map((check) => [
          check,
          answer(check, request),
        ]),
      ),
      usage: { input_tokens: 1000, output_tokens: 10, cost: 0.00002 },
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, sent };
}

describe('decision model rubric review', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('asks about one question per request and skips checks it has nothing to judge by', async () => {
    const { fetchMock, sent } = stubDecisions();
    const result = await requestDiagramQuizDecisionRubric(
      'key',
      'typesafe/jev-1.16',
      [hinted, unhinted],
      'Every option is a vertical flowchart. Author: someone@example.com',
      reserve(),
    );
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://openrouter.ai/api/v1/decisions',
    );
    expect(sent).toHaveLength(2);
    expect(sent[0].model).toBe('typesafe/jev-1.16');
    const state = JSON.parse(sent[0].state[0].content);
    expect(state).toMatchObject({
      stem: question.question,
      key: 'C',
      hint: 'Count the messages.',
      instructions: 'Every option is a vertical flowchart. Author: [email]',
    });
    expect(Object.keys(sent[0].questions)).toHaveLength(7);
    expect(sent[0].questions.visual_clues.type).toBe('noul');
    // Without a hint there is nothing to judge, and the check passes.
    expect(sent[1].questions).not.toHaveProperty('hint_quality');
    expect(result.questionChecks[1].checks.hint_quality).toBe('pass');
    expect(result.model).toBe('typesafe/jev-1.16-served');
    expect(result.inputTokens).toBe(2000);
    expect(result.outputTokens).toBe(20);
    expect(result.costUsd).toBeCloseTo(0.00004, 10);
    expect(result.sourceAssessments).toEqual([]);
    expect(result.quality.pedagogical_quality.choice).toBe('pass');
  });

  it('fails a check from the threshold up and reports the probability as the finding', async () => {
    stubDecisions((check) => ({
      type: 'noul',
      noul:
        check === 'visual_clues'
          ? 0.5
          : check === 'unique_answer'
            ? 0.49
            : 0.02,
    }));
    const result = await requestDiagramQuizDecisionRubric(
      'key',
      'typesafe/jev-1.16',
      [hinted],
      'Use flowcharts.',
      reserve(),
    );
    expect(result.questionChecks[0].checks).toMatchObject({
      visual_clues: 'fail',
      unique_answer: 'pass',
    });
    expect(result.quality.visual_clues.findings).toEqual([
      {
        questionIndex: 0,
        explanation:
          'The reviewer puts the chance of a problem at 50%. It is a decision model, so it gives no reason or quote.',
        optionExcerpts: [],
      },
    ]);
    expect(result.probabilities[0].checks.unique_answer).toBe(0.49);
    // A stricter threshold passes the same answer.
    const strict = await requestDiagramQuizDecisionRubric(
      'key',
      'typesafe/jev-1.16',
      [hinted],
      'Use flowcharts.',
      reserve(),
      { threshold: 0.6 },
    );
    expect(strict.questionChecks[0].checks.visual_clues).toBe('pass');
  });

  it('leaves a check open when the model did not answer it or had no context', async () => {
    const { sent } = stubDecisions((check) =>
      check === 'distractor_quality'
        ? { type: 'refusal' }
        : { type: 'noul', noul: 0.1 },
    );
    const result = await requestDiagramQuizDecisionRubric(
      'key',
      'typesafe/jev-1.16',
      [buildDiagramQuizRubricItem('tcp-1', 0, question, '')],
      '  ',
      reserve(),
    );
    expect(Object.keys(sent[0].questions).sort()).toEqual([
      'distractor_quality',
      'pedagogical_quality',
      'visual_clues',
    ]);
    expect(result.quality.distractor_quality.unclearReasons).toEqual([
      { questionIndex: 0, reason: 'no_answer' },
    ]);
    for (const check of [
      'instruction_adherence',
      'source_grounding',
      'unique_answer',
    ])
      expect(result.quality[check].unclearReasons).toEqual([
        { questionIndex: 0, reason: 'context_missing' },
      ]);
  });

  it('asks again only about the question whose request failed', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    let refusals = 1;
    const { sent } = stubDecisions(
      undefined,
      (request) => stemOf(request) === closing.stem && refusals-- > 0,
    );
    const reserveRequests = reserve();
    const review = requestDiagramQuizDecisionRubric(
      'key',
      'typesafe/jev-1.16',
      [hinted, closing],
      '',
      reserveRequests,
    );
    await vi.advanceTimersByTimeAsync(5_000);
    const result = await review;
    expect(sent.map(stemOf)).toEqual([hinted.stem, closing.stem, closing.stem]);
    // The second request counts against the daily limit.
    expect(reserveRequests.mock.calls).toEqual([[1]]);
    expect(result.incomplete).toBeUndefined();
    expect(result.questionChecks[1].checks.visual_clues).toBe('pass');
    expect(result.inputTokens).toBe(2000);
  });

  it('keeps the answered questions when one keeps failing', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const { sent } = stubDecisions(
      undefined,
      (request) => stemOf(request) === closing.stem,
    );
    const review = requestDiagramQuizDecisionRubric(
      'key',
      'typesafe/jev-1.16',
      [hinted, closing],
      '',
      reserve(),
    );
    await vi.advanceTimersByTimeAsync(5_000);
    const result = await review;
    expect(sent).toHaveLength(3);
    expect(result.incomplete).toBe(true);
    expect(result.questionChecks[0].checks.visual_clues).toBe('pass');
    expect(result.questionChecks[1].checks).toMatchObject({
      visual_clues: 'unclear',
      hint_quality: 'pass',
    });
    expect(result.quality.visual_clues.unclearReasons).toEqual([
      { questionIndex: 1, reason: 'no_answer' },
    ]);
    expect(result.probabilities[1]).toEqual({ questionIndex: 1, checks: {} });
    expect(result.inputTokens).toBe(1000);
    expect(result.costUsd).toBeCloseTo(0.00002, 10);
  });

  it('does not ask again when the daily limit is reached', async () => {
    const { sent } = stubDecisions(
      undefined,
      (request) => stemOf(request) === closing.stem,
    );
    const result = await requestDiagramQuizDecisionRubric(
      'key',
      'typesafe/jev-1.16',
      [hinted, closing],
      '',
      vi.fn().mockRejectedValue(new Error('Daily limit reached')),
    );
    expect(sent).toHaveLength(2);
    expect(result.incomplete).toBe(true);
    expect(result.questionChecks[0].checks.visual_clues).toBe('pass');
  });

  it('fails the review when no question is answered', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const { sent } = stubDecisions(undefined, () => true);
    const failure = expect(
      requestDiagramQuizDecisionRubric(
        'key',
        'typesafe/jev-1.16',
        [hinted, closing],
        '',
        reserve(),
      ),
    ).rejects.toThrow('Evaluation provider HTTP 429');
    await vi.advanceTimersByTimeAsync(5_000);
    await failure;
    expect(sent).toHaveLength(4);
  });

  it.each([
    ['typesafe/jev-1.16', true],
    ['typesafe/jev-1.13', true],
    ['~typesafe/jev-latest', true],
    ['typesafe/jev-router', false],
    ['nvidia/nemotron-3.5-super-vl:free', false],
    ['langchain/raven-1:free', false],
  ])('treats %s as a decision model: %s', (model, expected) => {
    expect(isDecisionRubricModel(model)).toBe(expected);
  });
});
