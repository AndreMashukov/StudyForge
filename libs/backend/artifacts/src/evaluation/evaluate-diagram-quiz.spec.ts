import { describe, expect, it, vi } from 'vitest';
import { ARTIFACT_EVALUATION_RUBRIC, type IArtifactEvaluation } from '@shared-types';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  getDocumentContent: vi.fn(),
  reserve: vi.fn(),
  request: vi.fn(),
  rubric: vi.fn(),
  runGates: vi.fn(),
  schemaGate: vi.fn(),
}));
vi.mock('@study-forge/backend-core/lib/firestore-paths', () => ({
  FirestorePaths: { diagramQuiz: () => ({ get: mocks.get }) },
}));
vi.mock('../firestore', () => ({
  FirestoreService: { getDocumentContent: mocks.getDocumentContent },
}));
vi.mock('./evaluation-store', () => ({
  reserveEvaluationRequests: mocks.reserve,
}));
vi.mock('./evaluation-judge', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./evaluation-judge')>()),
  requestEvaluationDecisions: mocks.request,
}));
vi.mock('./diagram-quiz-rubric', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./diagram-quiz-rubric')>()),
  requestDiagramQuizRubric: mocks.rubric,
}));
vi.mock('../artifact-definition', () => ({ runArtifactGates: mocks.runGates }));
vi.mock('../diagram-quiz/diagram-quiz-gates', () => ({
  diagramQuizGates: [],
  diagramQuizSchemaGate: { run: mocks.schemaGate },
}));

import {
  evaluateDiagramQuiz,
  quizEvaluationHash,
} from './evaluate-diagram-quiz';
import type { IEvaluationQuestion } from './evaluation-judge';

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
};

describe('post-generation artifact evaluation', () => {
  function mockDetailedRubric() {
    mocks.rubric.mockResolvedValue({
      quality: { hint_quality: { choice: 'pass', confidence: null, evidence: [] } },
      sourceAssessments: [],
      model: 'rubric-model',
      inputTokens: 20,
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
    const first = JSON.stringify(mocks.request.mock.calls[0][2]);
    expect(first).not.toContain('correctAnswer');
    expect(first).not.toContain('Hidden hint');
    expect(mocks.reserve).toHaveBeenLastCalledWith(2);
    expect(mocks.rubric.mock.lastCall?.[1]).toBe('provider/rubric-test:free');
    expect(mocks.request.mock.lastCall?.[1]).toBe(evaluation.model);
    expect(JSON.stringify(mocks.rubric.mock.lastCall?.[2])).toContain(
      'Hidden hint',
    );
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
});
