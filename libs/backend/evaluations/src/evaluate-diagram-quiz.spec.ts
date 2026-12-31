import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { Timestamp } from 'firebase-admin/firestore';
import {
  ARTIFACT_EVALUATION_RUBRIC,
  DEFAULT_ARTIFACT_RUBRIC_MODEL,
  type IArtifactEvaluation,
} from '@shared-types/artifact-evaluations';
import { joinLessonTexts } from '@shared-types/artifact-golden-cases';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  getDocumentContent: vi.fn(),
  reserve: vi.fn(),
  request: vi.fn(),
  rubric: vi.fn(),
  decisionRubric: vi.fn(),
  usage: vi.fn(),
  queryRuns: vi.fn(),
  runGates: vi.fn(),
  schemaGate: vi.fn(),
}));
vi.mock('@study-forge/backend-core/lib/firestore-paths', () => ({
  FirestorePaths: { diagramQuiz: () => ({ get: mocks.get }) },
}));
vi.mock('@study-forge/backend-artifacts/firestore', () => ({
  FirestoreService: { getDocumentContent: mocks.getDocumentContent },
}));
vi.mock('./evaluation-store', () => ({
  reserveEvaluationRequests: mocks.reserve,
}));
vi.mock('./generation-usage', () => ({ readGenerationCalls: mocks.usage }));
vi.mock('langsmith', () => ({
  Client: class {
    readProject = async () => ({ id: 'project' });
    runs = { query: mocks.queryRuns, getURL: async () => ({}) };
    traces = { listRuns: async () => ({ items: [] }) };
  },
}));
vi.mock('./evaluation-judge', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./evaluation-judge')>()),
  requestEvaluationDecisions: mocks.request,
}));
vi.mock('./diagram-quiz-rubric', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./diagram-quiz-rubric')>()),
  requestDiagramQuizRubric: mocks.rubric,
}));
vi.mock('./diagram-quiz-decision-rubric', () => ({
  requestDiagramQuizDecisionRubric: mocks.decisionRubric,
}));
vi.mock('@study-forge/backend-artifacts/artifact-definition', () => ({ runArtifactGates: mocks.runGates }));
vi.mock('@study-forge/backend-artifacts/diagram-quiz/diagram-quiz-gates', () => ({
  diagramQuizGates: [],
  diagramQuizSchemaGate: { run: mocks.schemaGate },
}));

import {
  evaluateDiagramQuiz,
  quizEvaluationHash,
} from './evaluate-diagram-quiz';
import type { IEvaluationQuestion } from './evaluation-judge';
import { ARTIFACT_PIPELINE_STATE_KEYS } from '@study-forge/backend-artifacts/artifact-pipeline-state-keys';

const now = '2026-12-01T00:00:00Z';
const evaluation: IArtifactEvaluation = {
  artifactKind: 'diagramQuiz',
  userId: 'user',
  recordId: 'quiz',
  generationStatus: 'completed',
  generationAt: now,
  status: 'running',
  rubricVersion: ARTIFACT_EVALUATION_RUBRIC,
  attempts: 3,
  createdAt: now,
  updatedAt: now,
  model: 'langchain/raven-1:free',
  rubricModel: 'provider/rubric-test:free',
};

describe('post-generation artifact evaluation', () => {
  function mockDetailedRubric() {
    mocks.rubric.mockResolvedValue({
      quality: { hint_quality: { choice: 'pass', confidence: null, evidence: [] } },
      questionChecks: [],
      sourceAssessments: [],
      model: 'rubric-model',
      inputTokens: 20,
      outputTokens: 7,
      costUsd: 0.002,
    });
  }
  it('audits a detached copy and preserves deterministic results when the judge is unavailable', async () => {
    const saved = {
      title: 'Quiz',
      documentId: 'source',
      questions: [
        {
          question: 'Which diagram?',
          diagrams: [
            'flowchart TD\n A-->B',
            'flowchart TD\n B-->A',
            'flowchart TD\n A-->C',
            'flowchart TD\n C-->B',
          ],
          correctAnswer: 0,
        },
      ],
    };
    mocks.get.mockResolvedValue({ exists: true, data: () => saved });
    mocks.getDocumentContent.mockResolvedValue('Source material');
    mocks.schemaGate.mockResolvedValue([]);
    mocks.runGates.mockImplementation(async (_gates, draft) => {
      draft.questions[0].diagrams[0] = 'sanitized copy';
      return { passed: true, failures: [] };
    });
    mocks.request.mockRejectedValue(new Error('Provider unavailable'));
    mocks.rubric.mockRejectedValue(new Error('Provider unavailable'));
    const result = await evaluateDiagramQuiz({
      evaluation,
      apiKey: 'test-key',
      langsmithKey: '',
    });
    expect(result.gatesChecked).toBe(true);
    expect(result.sanitizerChanged).toBe(true);
    expect(result.quizHash).toBe(quizEvaluationHash(saved));
    expect(result.issues).toContain('Artifact quality evaluation incomplete');
    expect(result.quality.source_grounding.unclearReasons).toEqual([
      { questionIndex: 0, reason: 'no_answer' },
    ]);
    expect(result.sourceAssessments).toEqual([
      { questionIndex: 0, support: 'unclear' },
    ]);
    expect(result.questionChecks).toMatchObject([
      { questionIndex: 0, checks: { source_grounding: 'unclear' } },
    ]);
    expect(result.verdict).toBe('review');
    expect(saved.questions[0].diagrams[0]).toBe('flowchart TD\n A-->B');
    expect(mocks.get).toHaveBeenCalledTimes(1);
  });

  it('evaluates final options without revealing the key, then runs the separate quality rubric', async () => {
    const saved = {
      title: 'Quiz',
      documentId: 'source',
      questions: [
        {
          question: 'Which diagram?',
          diagrams: ['A', 'B', 'C', 'D'],
          correctAnswer: 2,
          hint: 'Hidden hint',
        },
      ],
    };
    mocks.get.mockResolvedValue({ exists: true, data: () => saved });
    mocks.schemaGate.mockResolvedValue([]);
    mocks.runGates.mockResolvedValue({ passed: true, failures: [] });
    mocks.request.mockReset();
    mockDetailedRubric();
    mocks.request.mockImplementation(
      async (
        _key,
        _model,
        _messages,
        _refs,
        questions: Record<string, IEvaluationQuestion>,
      ) => ({
        answers: Object.fromEntries(
          Object.keys(questions).map((name) => [
            name,
            {
              choice: name.startsWith('item_') ? 'A' : 'pass',
              confidence: 0.8,
              evidence: [],
            },
          ]),
        ),
        inputTokens: 20,
        outputTokens: 5,
        costUsd: 0.001,
      }),
    );
    const result = await evaluateDiagramQuiz({
      evaluation: { ...evaluation, rubricModel: 'provider/rubric-test:free' },
      apiKey: 'test-key',
      langsmithKey: '',
    });
    expect(result.questions).toHaveLength(1);
    expect(result.quality.hint_quality.choice).toBe('pass');
    expect(result.inputTokens).toBe(40);
    expect(result.evaluatorOutputTokens).toBe(12);
    expect(result.evaluatorCostUsd).toBeCloseTo(0.003, 10);
    const first = JSON.stringify(mocks.request.mock.calls[0][2]);
    expect(first).not.toContain('correctAnswer');
    expect(first).not.toContain('Hidden hint');
    expect(mocks.reserve).toHaveBeenLastCalledWith(2);
    expect(mocks.rubric.mock.lastCall?.[1]).toBe('provider/rubric-test:free');
    // A second look is paid for only when the reviewer needs one.
    await mocks.rubric.mock.lastCall?.[4]();
    expect(mocks.reserve).toHaveBeenLastCalledWith(1);
    expect(mocks.request.mock.lastCall?.[1]).toBe(evaluation.model);
    expect(JSON.stringify(mocks.rubric.mock.lastCall?.[2])).toContain(
      'Hidden hint',
    );
  });
  it('asks a decision model about each question and reserves a request for each', async () => {
    const questions = Array.from({ length: 5 }, (_, index) => ({
      question: `Which diagram ${index}?`,
      diagrams: ['A', 'B', 'C', 'D'],
      correctAnswer: 2,
    }));
    mocks.get.mockResolvedValue({
      exists: true,
      data: () => ({ title: 'Quiz', documentId: 'source', questions }),
    });
    mocks.schemaGate.mockResolvedValue([]);
    mocks.runGates.mockResolvedValue({ passed: true, failures: [] });
    mocks.request.mockReset().mockRejectedValue(new Error('Not under test'));
    mocks.rubric.mockReset();
    mocks.reserve.mockReset();
    mocks.decisionRubric.mockResolvedValue({
      quality: {
        visual_clues: { choice: 'pass', confidence: null, evidence: [] },
      },
      questionChecks: [],
      sourceAssessments: [],
      probabilities: [],
      model: 'typesafe/jev-1.16-served',
      inputTokens: 30,
      outputTokens: 3,
      costUsd: 0.0001,
    });
    const result = await evaluateDiagramQuiz({
      evaluation: {
        ...evaluation,
        rubricModel: DEFAULT_ARTIFACT_RUBRIC_MODEL,
      },
      apiKey: 'test-key',
      langsmithKey: '',
    });
    // One blind-answer request for the batch, then one rubric request per question.
    expect(mocks.reserve).toHaveBeenCalledTimes(1);
    expect(mocks.reserve).toHaveBeenCalledWith(6);
    expect(mocks.decisionRubric).toHaveBeenCalledTimes(1);
    expect(mocks.decisionRubric.mock.lastCall?.[1]).toBe(
      DEFAULT_ARTIFACT_RUBRIC_MODEL,
    );
    expect(mocks.decisionRubric.mock.lastCall?.[2]).toHaveLength(5);
    // Requests it has to repeat count against the daily limit too.
    expect(mocks.decisionRubric.mock.lastCall?.[4]).toBe(mocks.reserve);
    expect(mocks.rubric).not.toHaveBeenCalled();
    expect(result.rubricModel).toBe('typesafe/jev-1.16-served');
    expect(result.quality.visual_clues.choice).toBe('pass');
  });
  it('excludes choices that cite a different question', async () => {
    mockDetailedRubric();
    const question = {
      question: 'Choose a diagram',
      diagrams: ['A', 'B', 'C', 'D'],
      correctAnswer: 0,
    };
    mocks.get.mockResolvedValue({
      exists: true,
      data: () => ({ title: 'Quiz', questions: [question, question] }),
    });
    mocks.schemaGate.mockResolvedValue([]);
    mocks.runGates.mockResolvedValue({ passed: true, failures: [] });
    mocks.request.mockImplementation(
      async (
        _key,
        _model,
        _messages,
        _refs,
        questions: Record<string, IEvaluationQuestion>,
      ) => ({
        answers: Object.fromEntries(
          Object.keys(questions).map((name) => [
            name,
            name.startsWith('item_')
              ? {
                  choice: 'A',
                  confidence: 0.95,
                  evidence: [{ step: 'final_question', questionIndex: 1 }],
                }
              : { choice: 'pass', confidence: 0.95, evidence: [] },
          ]),
        ),
        inputTokens: 10,
        outputTokens: 5,
      }),
    );
    const result = await evaluateDiagramQuiz({
      evaluation,
      apiKey: 'test-key',
      langsmithKey: '',
    });
    expect(result.questions.map((item) => item.questionIndex)).toEqual([1]);
    expect(result.issues).toContain(
      'Judge cited a different question for item 1',
    );
  });

  it('records every outcome when the gates and the reviewer find more than the cap', async () => {
    const question = {
      question: 'Choose a diagram',
      diagrams: ['A', 'B', 'C', 'D'],
      correctAnswer: 0,
    };
    // More than one batch.
    mocks.get.mockResolvedValue({
      exists: true,
      data: () => ({ title: 'Quiz', questions: Array(10).fill(question) }),
    });
    mocks.schemaGate.mockResolvedValue([]);
    mocks.runGates.mockResolvedValue({
      passed: false,
      failures: [0, 1, 2, 3].flatMap((questionIndex) =>
        [0, 1, 2, 3].map((diagramIndex) => ({
          gateId: 'cutLabels',
          severity: 'blocker',
          message: 'Cut label',
          path: `questions[${questionIndex}].diagrams[${diagramIndex}]`,
          repairTarget: {
            questionIndex,
            diagramIndex,
            comparedDiagramIndex: (diagramIndex + 1) % 4,
          },
        })),
      ),
    });
    // The reviewer fails the last question of each batch.
    mocks.rubric.mockImplementation(
      async (_key, _model, items: { questionIndex: number }[]) => ({
        quality: {
          visual_clues: {
            choice: 'fail',
            confidence: null,
            evidence: [],
            findings: items.slice(-1).map(({ questionIndex }) => ({
              questionIndex,
              explanation: 'Icon',
              optionExcerpts: [],
            })),
          },
        },
        questionChecks: items.map(({ questionIndex }, index) => ({
          questionIndex,
          checks: {
            unique_answer: 'pass',
            visual_clues: index === items.length - 1 ? 'fail' : 'pass',
          },
        })),
        sourceAssessments: [],
        model: 'rubric-model',
        inputTokens: 0,
        outputTokens: 0,
      }),
    );
    const result = await evaluateDiagramQuiz({
      evaluation,
      apiKey: 'test-key',
      langsmithKey: '',
    });
    const findings = result.quality.visual_clues.findings ?? [];
    expect(findings).toHaveLength(12);
    expect(findings.map(({ questionIndex }) => questionIndex)).toEqual(
      expect.arrayContaining([7, 9]),
    );
    expect(result.gateFailures).toHaveLength(16);
    // The gates fail the first four questions, although the reviewer passed them.
    const failed = [0, 1, 2, 3, 7, 9];
    expect(result.questionChecks).toEqual(
      Array.from({ length: 10 }, (_, questionIndex) => ({
        questionIndex,
        checks: {
          unique_answer: 'pass',
          visual_clues: failed.includes(questionIndex) ? 'fail' : 'pass',
        },
      })),
    );
  });

  it('fails visual balance for an uneven layout without blocking the quiz', async () => {
    const chain = 'flowchart TD\n A[One] --> B[Two]\n B --> C[Three]';
    const fork = 'flowchart TD\n A[One] --> B[Two]\n A --> C[Three]';
    const ask = (diagrams: string[]) => ({
      question: 'Which diagram?',
      diagrams,
      correctAnswer: 0,
    });
    mocks.get.mockResolvedValue({
      exists: true,
      data: () => ({
        title: 'Quiz',
        questions: [
          ask([chain, chain, chain, chain]),
          ask([chain, fork, chain, chain]),
        ],
      }),
    });
    mocks.schemaGate.mockResolvedValue([]);
    mocks.runGates.mockResolvedValue({ passed: true, failures: [] });
    const pass = { choice: 'pass', confidence: null, evidence: [] };
    mocks.rubric.mockResolvedValue({
      quality: { visual_clues: pass },
      questionChecks: [0, 1].map((questionIndex) => ({
        questionIndex,
        checks: { visual_clues: 'pass', unique_answer: 'pass' },
      })),
      sourceAssessments: [],
      model: 'rubric-model',
      inputTokens: 0,
      outputTokens: 0,
    });
    const result = await evaluateDiagramQuiz({
      evaluation,
      apiKey: 'test-key',
      langsmithKey: '',
    });
    expect(result.gateFailures).toMatchObject([
      {
        gateId: 'unevenLayout',
        severity: 'warning',
        path: 'questions[1].diagrams[1]',
      },
    ]);
    expect(result.quality.visual_clues).toMatchObject({
      choice: 'fail',
      findings: [{ questionIndex: 1 }],
    });
    expect(result.questionChecks).toEqual([
      {
        questionIndex: 0,
        checks: { visual_clues: 'pass', unique_answer: 'pass' },
      },
      {
        questionIndex: 1,
        checks: { visual_clues: 'fail', unique_answer: 'pass' },
      },
    ]);
    expect(result.verdict).toBe('review');
  });

  const generationUsage = {
    inputTokens: 26_980,
    cachedInputTokens: 0,
    outputTokens: 52_566,
    reasoningTokens: 47_991,
    costUsd: 0.03,
    calls: 7,
    unpricedCalls: 0,
  };

  const generation = {
    usage: generationUsage,
    generationModel: 'Together: vendor/first-call',
  };

  it('records what the generation used, timed from the quiz record when there is no trace', async () => {
    mocks.usage.mockResolvedValue(generation);
    mocks.get.mockResolvedValue({
      exists: true,
      data: () => ({
        title: 'Quiz',
        questions: [],
        generationModel: 'Together: vendor/saved',
        createdAt: Timestamp.fromMillis(1_000),
        completedAt: Timestamp.fromMillis(164_000),
      }),
    });
    const result = await evaluateDiagramQuiz({
      evaluation,
      apiKey: 'test-key',
      langsmithKey: '',
    });
    expect(mocks.usage).toHaveBeenLastCalledWith(evaluation);
    expect(result.generationUsage).toEqual(generationUsage);
    expect(result.generationModel).toBe('Together: vendor/saved');
    expect(result.traceStatus).toBe('missing');
    expect(result.generationDurationMs).toBe(163_000);
  });

  it('records a failed generation and its model, timed from its first attempt', async () => {
    mocks.usage.mockResolvedValue(generation);
    mocks.request.mockResolvedValue({
      answers: {},
      inputTokens: 10,
      outputTokens: 5,
    });
    const attempt = (id: string, start_time: string, end_time: string) => ({
      id,
      name: 'diagram-quiz',
      trace_id: id,
      start_time,
      end_time,
      metadata: { userId: 'user', recordId: 'quiz' },
    });
    mocks.queryRuns.mockImplementation(async function* () {
      yield attempt('first', '2026-12-01T00:00:00Z', '2026-12-01T00:01:00Z');
      yield attempt('second', '2026-12-01T00:01:30Z', '2026-12-01T00:03:00Z');
    });
    const result = await evaluateDiagramQuiz({
      evaluation: { ...evaluation, generationStatus: 'failed' },
      apiKey: 'test-key',
      langsmithKey: 'test-key',
    });
    expect(result.traceId).toBe('second');
    expect(result.generationDurationMs).toBe(180_000);
    expect(result.generationUsage).toEqual(generationUsage);
    expect(result.generationModel).toBe('Together: vendor/first-call');
  });

  describe('what the reviewers got', () => {
    const hashText = (text: string) =>
      createHash('sha256').update(text).digest('hex');
    /** The lessons have changed since the quiz was generated. */
    const evaluate = (context?: object) => {
      mockDetailedRubric();
      mocks.request.mockRejectedValue(new Error('Provider unavailable'));
      mocks.schemaGate.mockResolvedValue([]);
      mocks.runGates.mockResolvedValue({ passed: true, failures: [] });
      mocks.getDocumentContent.mockImplementation(
        async (_userId: string, id: string) => `Current ${id}`,
      );
      mocks.get.mockResolvedValue({
        exists: true,
        data: () => ({
          title: 'Quiz',
          documentIds: ['one', 'two'],
          questions: [
            {
              question: 'Which diagram?',
              diagrams: ['A', 'B', 'C', 'D'],
              correctAnswer: 0,
            },
          ],
        }),
      });
      mocks.queryRuns.mockImplementation(async function* () {
        yield {
          id: 'run',
          name: 'diagram-quiz',
          trace_id: 'run',
          start_time: now,
          end_time: now,
          metadata: { userId: 'user', recordId: 'quiz' },
          outputs: { [ARTIFACT_PIPELINE_STATE_KEYS.context]: context },
        };
      });
      return evaluateDiagramQuiz({
        evaluation,
        apiKey: 'test-key',
        langsmithKey: context ? 'test-key' : '',
      });
    };

    it('is stored with the result, without email addresses', async () => {
      const result = await evaluate({
        sourceContent: { title: 'Tea', content: 'Original text' },
        enhancedPrompt: 'Ask me@example.com.\n\nUse short labels.',
      });
      expect(result.sourceStatus).toBe('original');
      expect(result.lessonHash).toBe(hashText('Original text'));
      expect(result.instructions).toBe('Ask [email].\n\nUse short labels.');
    });

    it('is the current text of all lessons once the trace is gone', async () => {
      const result = await evaluate();
      expect(result.sourceStatus).toBe('current');
      const text = 'Current one\n\n---\n\nCurrent two';
      expect(result.lessonHash).toBe(hashText(text));
      expect(result.instructions).toBe('');
      const [item] = mocks.rubric.mock.lastCall?.[2] ?? [];
      expect(item.normalizedSource).toBe('Current one --- Current two');
      // The admin app works out the same text to recognize the lessons.
      expect(
        joinLessonTexts([
          { content: 'Current one', contentFormat: 'markdown' },
          { content: 'Current two', contentFormat: 'markdown' },
        ]),
      ).toBe(text);
    });

    it('leaves out instructions that could make the record too large', async () => {
      const result = await evaluate({
        sourceContent: { title: 'Tea', content: 'Original text' },
        enhancedPrompt: 'x'.repeat(100_001),
      });
      expect(result.instructions).toBeUndefined();
      expect(result.lessonHash).toBe(hashText('Original text'));
    });
  });
});
