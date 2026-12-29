import { describe, expect, it } from 'vitest';
import {
  ARTIFACT_EVALUATION_RUBRIC,
  type IArtifactEvaluation,
  type IArtifactEvaluationAnswer,
  type IArtifactEvaluationResult,
} from '@shared-types/artifact-evaluations';
import {
  countUsableQuestions,
  describeInconclusiveCheck,
  formatCostPerUsableQuestion,
  sumUsableQuestions,
} from './usable-questions';

function answer(
  choice: string,
  fields: Partial<IArtifactEvaluationAnswer> = {},
): IArtifactEvaluationAnswer {
  return { choice, confidence: null, evidence: [], ...fields };
}

const finding = (questionIndex: number) =>
  answer('fail', {
    findings: [{ questionIndex, explanation: 'Defect', optionExcerpts: [] }],
  });
const unclear = (questionIndex: number) =>
  answer('unclear', {
    unclearReasons: [{ questionIndex, reason: 'quote_not_found' }],
  });
const judged = (questionIndex: number, choice = 'A') => ({
  questionIndex,
  storedAnswer: 'A',
  answer: answer(choice),
  matches: choice === 'A',
});
const blocker = (path?: string) => ({
  gateId: 'schema',
  severity: 'blocker' as const,
  path,
});
const QUALITY = {
  source_grounding: answer('pass'),
  unique_answer: answer('pass'),
  distractor_quality: answer('pass'),
  visual_clues: answer('pass'),
};
const CHECKS = {
  source_grounding: 'pass',
  unique_answer: 'pass',
  distractor_quality: 'pass',
  visual_clues: 'pass',
} as const;

/** A quiz where every question passes every check, with the given changes. */
function evaluation(
  fields: Partial<IArtifactEvaluationResult> = {},
  generationStatus: IArtifactEvaluation['generationStatus'] = 'completed',
) {
  const questionCount = fields.questionCount ?? 5;
  return {
    rubricVersion: ARTIFACT_EVALUATION_RUBRIC,
    generationStatus,
    result: {
      verdict: 'pass' as const,
      traceStatus: 'available' as const,
      sourceStatus: 'original' as const,
      questionCount,
      optionCount: 4 * questionCount,
      gateFailures: [],
      sanitizerChanged: false,
      gatesChecked: true,
      questions: Array.from({ length: questionCount }, (_, index) =>
        judged(index),
      ),
      quality: QUALITY,
      trajectory: {},
      inputTokens: 0,
      issues: [],
      ...fields,
    },
  };
}

const usage = {
  inputTokens: 1_000,
  cachedInputTokens: 0,
  outputTokens: 1_000,
  reasoningTokens: 0,
  costUsd: 0.04,
  calls: 2,
  unpricedCalls: 0,
};

describe('usable questions', () => {
  it('counts questions that pass every check', () => {
    expect(countUsableQuestions(evaluation())).toEqual({
      requested: 5,
      usable: 5,
      inconclusive: 0,
      failed: 0,
    });
  });

  it.each<[string, Partial<IArtifactEvaluationResult>]>([
    ['a gate blocker', { gateFailures: [blocker('questions[1].diagrams[2]')] }],
    [
      'a different answer',
      {
        questions: [0, 1, 2, 3, 4].map((index) =>
          judged(index, index === 1 ? 'B' : 'A'),
        ),
      },
    ],
    [
      'several correct options',
      {
        questions: [0, 1, 2, 3, 4].map((index) =>
          judged(index, index === 1 ? 'ambiguous' : 'A'),
        ),
      },
    ],
    [
      'source grounding',
      { quality: { ...QUALITY, source_grounding: finding(1) } },
    ],
    [
      'answer uniqueness',
      { quality: { ...QUALITY, unique_answer: finding(1) } },
    ],
    [
      'distractor quality',
      { quality: { ...QUALITY, distractor_quality: finding(1) } },
    ],
    ['visual balance', { quality: { ...QUALITY, visual_clues: finding(1) } }],
    [
      'a failure next to an inconclusive check',
      {
        quality: {
          ...QUALITY,
          unique_answer: finding(1),
          visual_clues: unclear(1),
        },
      },
    ],
  ])('fails only the question with %s', (_name, fields) => {
    expect(countUsableQuestions(evaluation(fields))).toEqual({
      requested: 5,
      usable: 4,
      inconclusive: 0,
      failed: 1,
    });
  });

  it.each<[string, Partial<IArtifactEvaluationResult>, number]>([
    [
      'the judge could not tell',
      {
        questions: [0, 1, 2, 3, 4].map((index) =>
          judged(index, index === 1 ? 'unclear' : 'A'),
        ),
      },
      1,
    ],
    [
      'the judge gave no answer',
      { questions: [0, 2, 3, 4].map((index) => judged(index)) },
      1,
    ],
    [
      'a check names the question',
      { quality: { ...QUALITY, source_grounding: unclear(1) } },
      1,
    ],
    [
      'a check names no question',
      { quality: { ...QUALITY, source_grounding: answer('unclear') } },
      5,
    ],
    [
      'a check is missing',
      { quality: { source_grounding: answer('pass') } },
      5,
    ],
  ])('is inconclusive when %s', (_name, fields, inconclusive) => {
    expect(countUsableQuestions(evaluation(fields))).toEqual({
      requested: 5,
      usable: 5 - inconclusive,
      inconclusive,
      failed: 0,
    });
  });

  it('reads the stored outcomes instead of the findings', () => {
    const counts = countUsableQuestions(
      evaluation({
        quality: { ...QUALITY, source_grounding: finding(0) },
        questionChecks: [
          { questionIndex: 0, checks: CHECKS },
          { questionIndex: 1, checks: { ...CHECKS, visual_clues: 'fail' } },
          { questionIndex: 2, checks: { ...CHECKS, unique_answer: 'unclear' } },
          // A check without an outcome, then a question without any.
          { questionIndex: 3, checks: { source_grounding: 'pass' } },
        ],
      }),
    );
    expect(counts).toEqual({
      requested: 5,
      usable: 1,
      inconclusive: 3,
      failed: 1,
    });
  });

  it('does not trust a full findings list about the questions it leaves out', () => {
    // Saved before the outcomes were. Twelve findings may be all that were kept.
    const saved = (count: number) =>
      evaluation({
        quality: {
          ...QUALITY,
          visual_clues: answer('fail', {
            findings: Array.from({ length: count }, (_, index) => ({
              questionIndex: index % 3,
              explanation: 'Cut label',
              optionExcerpts: [],
            })),
          }),
        },
      });
    expect(countUsableQuestions(saved(11))).toEqual({
      requested: 5,
      usable: 2,
      inconclusive: 0,
      failed: 3,
    });
    expect(countUsableQuestions(saved(12))).toEqual({
      requested: 5,
      usable: 0,
      inconclusive: 2,
      failed: 3,
    });
  });

  it('ignores warnings and the checks outside the definition', () => {
    const counts = countUsableQuestions(
      evaluation({
        gateFailures: [
          { ...blocker('questions[0]'), severity: 'warning' as const },
        ],
        quality: {
          ...QUALITY,
          instruction_adherence: finding(0),
          hint_quality: finding(1),
          pedagogical_quality: unclear(2),
        },
      }),
    );
    expect(counts?.usable).toBe(5);
  });

  it('applies a blocker to the question it names, or to the whole quiz', () => {
    const named = evaluation({
      questionCount: 11,
      gateFailures: [blocker('questions[10].diagrams[0]')],
    });
    expect(countUsableQuestions(named)).toMatchObject({
      usable: 10,
      failed: 1,
    });
    for (const path of ['title', undefined])
      expect(
        countUsableQuestions(evaluation({ gateFailures: [blocker(path)] })),
      ).toMatchObject({ usable: 0, failed: 5 });
  });

  it('counts missing questions as failed, and extra questions as requested', () => {
    expect(countUsableQuestions(evaluation({ questionCount: 3 }))).toEqual({
      requested: 5,
      usable: 3,
      inconclusive: 0,
      failed: 2,
    });
    expect(
      countUsableQuestions(evaluation({ questionCount: 8 })),
    ).toMatchObject({ requested: 8, usable: 8 });
    const none = { requested: 5, usable: 0, inconclusive: 0, failed: 5 };
    expect(
      countUsableQuestions(evaluation({ questionCount: 0 }, 'failed')),
    ).toEqual(none);
    // The saved quiz could not be read.
    expect(
      countUsableQuestions(
        evaluation({ questionCount: 0, gateFailures: [blocker()] }),
      ),
    ).toEqual(none);
  });

  it('measures nothing for a deleted quiz, an earlier rubric or a pending evaluation', () => {
    for (const unmeasured of [
      evaluation({ questionCount: 0 }),
      { ...evaluation(), rubricVersion: 'diagram-quiz-v4' },
      { ...evaluation(), result: undefined },
    ])
      expect(countUsableQuestions(unmeasured)).toBeUndefined();
  });

  it('adds up evaluations and spreads the cost of failed ones', () => {
    const evaluations = [
      evaluation({
        generationUsage: usage,
        quality: { ...QUALITY, unique_answer: unclear(0) },
      }),
      evaluation({ questionCount: 0, generationUsage: usage }, 'failed'),
      {
        ...evaluation({ generationUsage: usage }),
        rubricVersion: 'diagram-quiz-v4',
      },
      evaluation(),
    ];
    expect(sumUsableQuestions(evaluations)).toEqual({
      requested: 15,
      usable: 9,
      inconclusive: 1,
      failed: 5,
    });
    // $0.08 for the four usable questions of the first two. The last has no cost.
    expect(formatCostPerUsableQuestion(evaluations)).toBe('$0.02');
    expect(formatCostPerUsableQuestion(evaluations.slice(1))).toBe('—');
    expect(
      formatCostPerUsableQuestion([
        evaluation({ generationUsage: { ...usage, unpricedCalls: 2 } }),
      ]),
    ).toBe('—');
    expect(sumUsableQuestions([]).requested).toBe(0);
  });
});

describe('inconclusive check', () => {
  const describeGrounding = (fields: Partial<IArtifactEvaluationResult>) =>
    describeInconclusiveCheck('source_grounding', evaluation(fields).result);

  it('counts the stored outcomes', () => {
    const outcomes = ['pass', 'unclear', 'pass', 'pass', 'pass'] as const;
    expect(
      describeGrounding({
        quality: { ...QUALITY, source_grounding: answer('unclear') },
        questionChecks: outcomes.map((outcome, questionIndex) => ({
          questionIndex,
          checks: { ...CHECKS, source_grounding: outcome },
        })),
      }),
    ).toBe('4 of 5 passed, 1 inconclusive');
  });

  it('counts the questions named by an earlier evaluation', () => {
    expect(
      describeGrounding({
        quality: {
          ...QUALITY,
          source_grounding: answer('unclear', {
            unclearReasons: [0, 3].map((questionIndex) => ({
              questionIndex,
              reason: 'evidence_missing',
            })),
          }),
        },
      }),
    ).toBe('3 of 5 passed, 2 inconclusive');
  });

  it('gives no count when it is not known which questions are affected', () => {
    expect(
      describeGrounding({
        quality: { ...QUALITY, source_grounding: answer('unclear') },
      }),
    ).toBe('Inconclusive');
    // A check of the generation process is not made on each question.
    expect(describeInconclusiveCheck('termination')).toBe('Inconclusive');
  });
});
