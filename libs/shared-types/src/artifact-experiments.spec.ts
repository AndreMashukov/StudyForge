import { describe, expect, it } from 'vitest';
import {
  goldenQuizKey,
  isMisjudged,
  scoreExperiment,
  selectComparableLabels,
  type IArtifactExperimentAnswer,
  type IArtifactExperimentReview,
} from './artifact-experiments';
import type { IArtifactGoldenChecks } from './artifact-golden-cases';

const review = (
  repetition: number,
  ...answers: IArtifactExperimentAnswer[]
): IArtifactExperimentReview => ({ quizKey: 'quiz', repetition, answers });
const says = (
  caseId: string,
  checks: IArtifactExperimentAnswer['checks'],
): IArtifactExperimentAnswer => ({ caseId, checks });
const labels = (entries: Record<string, IArtifactGoldenChecks>) =>
  new Map(Object.entries(entries));

describe('scoreExperiment', () => {
  const two = labels({
    'quiz-1': { unique_answer: 'fail', visual_clues: 'pass' },
    'quiz-2': { unique_answer: 'fail' },
  });

  it('averages over the runs and gives the lowest and highest one', () => {
    const scores = scoreExperiment(
      {
        reviews: [
          review(
            0,
            says('quiz-1', { unique_answer: 'fail', visual_clues: 'fail' }),
            says('quiz-2', { unique_answer: 'fail' }),
          ),
          review(
            1,
            says('quiz-1', { unique_answer: 'fail', visual_clues: 'pass' }),
            says('quiz-2', { unique_answer: 'pass' }),
          ),
        ],
      },
      two,
      0.5,
    );
    expect(scores).toMatchObject({ questions: 2, completeRuns: 2 });
    expect(scores.total).toEqual({
      labeled: 2,
      found: 1.5,
      fine: 1,
      falseAlarms: 0.5,
      unclear: 0,
      foundRange: { low: 1, high: 2 },
      falseAlarmsRange: { low: 0, high: 1 },
    });
    expect(scores.checks.unique_answer.found).toBe(1.5);
    expect(scores.checks.visual_clues).toMatchObject({ labeled: 0, fine: 1 });
  });

  it('does not count a missing answer as a miss, or its run in the range', () => {
    const { total, completeRuns } = scoreExperiment(
      {
        reviews: [
          review(
            0,
            says('quiz-1', { unique_answer: 'fail' }),
            says('quiz-2', { unique_answer: 'fail' }),
          ),
          review(1, says('quiz-1', { unique_answer: 'fail' })),
        ],
      },
      two,
      0.5,
    );
    expect(total.found).toBe(2);
    expect(completeRuns).toBe(1);
    expect(total.foundRange).toBeUndefined();
  });

  it('counts an open check as neither found nor a false alarm', () => {
    const { total, judgements } = scoreExperiment(
      {
        reviews: [
          review(
            0,
            says('quiz-1', {
              unique_answer: 'unclear',
              visual_clues: 'unclear',
            }),
          ),
        ],
      },
      two,
      0.5,
    );
    expect(total).toMatchObject({ found: 0, falseAlarms: 0, unclear: 2 });
    expect(judgements.filter(isMisjudged).map(({ check }) => check)).toEqual([
      'unique_answer',
    ]);
  });

  it('judges by the current labels', () => {
    const reviews = [
      review(
        0,
        says('quiz-1', { unique_answer: 'fail' }),
        says('quiz-2', { unique_answer: 'fail' }),
      ),
    ];
    // One label is corrected, and the other is gone.
    const { questions, total } = scoreExperiment(
      { reviews },
      labels({ 'quiz-1': { unique_answer: 'pass' } }),
      0.5,
    );
    expect(questions).toBe(1);
    expect(total).toMatchObject({ labeled: 0, found: 0, falseAlarms: 1 });
    expect(scoreExperiment({ reviews }, new Map(), 0.5)).toMatchObject({
      questions: 0,
      completeRuns: 1,
      total: { labeled: 0, found: 0, fine: 0, falseAlarms: 0 },
    });
  });

  it('applies the cut-off to stored probabilities, and keeps verdicts without one', () => {
    const reviews = [
      review(0, {
        caseId: 'quiz-1',
        checks: { unique_answer: 'pass', visual_clues: 'pass' },
        probabilities: { unique_answer: 0.4 },
      }),
    ];
    const found = (threshold: number) =>
      scoreExperiment({ reviews }, two, threshold).total;
    expect(found(0.5)).toMatchObject({ found: 0, falseAlarms: 0 });
    expect(found(0.4)).toMatchObject({ found: 1, falseAlarms: 0 });
  });
});

describe('selectComparableLabels', () => {
  it('keeps the labeled questions that every experiment answered', () => {
    const first = { reviews: [review(0, says('a-1', {}), says('a-2', {}))] };
    const second = { reviews: [review(0, says('a-2', {}), says('a-3', {}))] };
    const all = labels({
      'a-1': { unique_answer: 'pass' },
      'a-2': { unique_answer: 'pass' },
      'a-3': { unique_answer: 'pass' },
    });
    expect([...selectComparableLabels(all, [first, second]).keys()]).toEqual([
      'a-2',
    ]);
    // The labeler could not tell which options are right.
    expect(selectComparableLabels(labels({ 'a-2': {} }), [first]).size).toBe(0);
  });
});

it('finds the quiz of a question', () => {
  expect(goldenQuizKey('0ab1-12')).toBe('0ab1');
});
