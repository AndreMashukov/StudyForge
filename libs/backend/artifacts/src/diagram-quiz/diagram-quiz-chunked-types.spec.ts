import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('firebase-functions/v2', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { logger } from 'firebase-functions/v2';
import {
  parseDiagramQuizDiagramBatchResponse,
  parseDiagramQuizQuestionPlanResponse,
} from './diagram-quiz-chunked-types';

const READABLE_MESSAGE =
  'The AI returned a quiz in the wrong format. Please generate it again.';

function planJson(optionPlans: string[], correctAnswer = 0): string {
  return JSON.stringify({
    title: 'Graph memory',
    questions: [
      {
        question: 'Which diagram shows the four layers?',
        correctAnswer,
        optionPlans,
        hint: 'Follow the arrows',
        knowledge: {
          subjectName: 'Knowledge graphs',
          knowledgeDomainName: 'AI memory',
          topicTags: ['layers'],
        },
      },
    ],
  });
}

describe('parseDiagramQuizQuestionPlanResponse', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('drops wrong options the model listed twice', () => {
    const { questions } = parseDiagramQuizQuestionPlanResponse(
      planJson(['right', 'a', 'b', 'c', 'a', 'b', 'c']),
    );

    expect(questions[0].optionPlans).toEqual(['right', 'a', 'b', 'c']);
    expect(questions[0].correctAnswer).toBe(0);
  });

  it('keeps the answer key on the correct option when a copy before it is dropped', () => {
    const { questions } = parseDiagramQuizQuestionPlanResponse(
      planJson(['a', 'a', 'right', 'b', 'c'], 2),
    );

    expect(questions[0].optionPlans).toEqual(['a', 'right', 'b', 'c']);
    expect(questions[0].optionPlans[questions[0].correctAnswer]).toBe('right');
  });

  it('leaves a plan with four options unchanged', () => {
    const { questions } = parseDiagramQuizQuestionPlanResponse(
      planJson(['a', 'right', 'b', 'c'], 1),
    );

    expect(questions[0].optionPlans).toEqual(['a', 'right', 'b', 'c']);
    expect(questions[0].correctAnswer).toBe(1);
  });

  it.each([
    ['five different options', ['right', 'a', 'b', 'c', 'd'], 0],
    ['fewer than four options once copies are dropped', ['right', 'a', 'b', 'a', 'b'], 0],
    ['an answer key that names no option', ['right', 'a', 'b', 'c', 'a'], 9],
  ])('rejects %s', (_label, optionPlans, correctAnswer) => {
    expect(() =>
      parseDiagramQuizQuestionPlanResponse(planJson(optionPlans, correctAnswer)),
    ).toThrow(READABLE_MESSAGE);
  });

  it('logs which field was wrong, because the error itself is written for the learner', () => {
    expect(() =>
      parseDiagramQuizQuestionPlanResponse(planJson(['right', 'a', 'b', 'c', 'd'])),
    ).toThrow(READABLE_MESSAGE);

    expect(logger.warn).toHaveBeenCalledWith(
      expect.any(String),
      { reason: expect.stringContaining('questions[0].optionPlans') },
    );
  });

  it('gives the same readable error for text that is not JSON', () => {
    expect(() =>
      parseDiagramQuizQuestionPlanResponse('Sorry, I cannot do that.'),
    ).toThrow(READABLE_MESSAGE);
  });
});

describe('parseDiagramQuizDiagramBatchResponse', () => {
  it('gives the same readable error when a question does not have four diagrams', () => {
    const raw = JSON.stringify({
      questions: [{ index: 0, diagrams: ['flowchart TD\n  A --> B'] }],
    });

    expect(() => parseDiagramQuizDiagramBatchResponse(raw)).toThrow(READABLE_MESSAGE);
  });
});
