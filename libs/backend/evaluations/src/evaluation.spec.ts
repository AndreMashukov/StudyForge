import { describe, expect, it, vi } from 'vitest';
import type { IArtifactEvaluationResult } from '@shared-types/artifact-evaluations';
import {
  terminalDiagramQuizGeneration,
  terminalExternalDiagramQuizGeneration,
} from './evaluation-store';
import {
  buildBlindQuestionBatch,
  quizEvaluationHash,
  resultVerdict,
} from './evaluate-diagram-quiz';
import { requestEvaluationDecisions } from './evaluation-judge';
import type { IDiagramQuizDraft } from '@study-forge/backend-artifacts/diagram-quiz/diagram-quiz-types';

// These tests exercise pure inputs and outputs. No live Firebase or judge calls.
vi.mock('@study-forge/backend-artifacts/firestore', () => ({
  FirestoreService: { getDocumentContent: vi.fn() },
}));

const job = {
  kind: 'artifactAgent',
  artifactKind: 'diagramQuiz',
  recordId: 'quiz',
  status: 'completed',
};
const now = '2026-12-23T00:00:00.000Z';

describe('terminal diagram quiz evaluation requests', () => {
  it('accepts completed and failed diagram quiz jobs only after a terminal transition', () => {
    expect(
      terminalDiagramQuizGeneration(
        'user',
        'job',
        { status: 'processing' },
        job,
        now,
      ),
    ).toEqual({
      userId: 'user',
      jobId: 'job',
      recordId: 'quiz',
      generationStatus: 'completed',
      generationAt: now,
    });
    expect(
      terminalDiagramQuizGeneration(
        'user',
        'job',
        { status: 'processing' },
        { ...job, status: 'failed' },
        now,
      )?.generationStatus,
    ).toBe('failed');
    expect(
      terminalDiagramQuizGeneration(
        'user',
        'job',
        { status: 'completed' },
        job,
        now,
      ),
    ).toBeNull();
    expect(
      terminalDiagramQuizGeneration(
        'user',
        'job',
        { status: 'failed' },
        job,
        now,
      ),
    ).toBeNull();
    expect(
      terminalDiagramQuizGeneration(
        'user',
        'job',
        { status: 'queued' },
        { ...job, status: 'processing' },
        now,
      ),
    ).toBeNull();
    expect(
      terminalDiagramQuizGeneration(
        'user',
        'job',
        { status: 'processing' },
        { ...job, artifactKind: 'flashcards' },
        now,
      ),
    ).toBeNull();
    expect(
      terminalDiagramQuizGeneration(
        'user',
        'job',
        { status: 'processing' },
        { ...job, recordId: '' },
        now,
      ),
    ).toBeNull();
  });
});

describe('inline external diagram quiz generations', () => {
  it('requests evaluation only when an externally generated quiz becomes terminal', () => {
    const pending = {
      generationOrigin: 'externalApi',
      generationStatus: 'pending',
    };
    const completed = { ...pending, generationStatus: 'completed' };
    expect(
      terminalExternalDiagramQuizGeneration(
        'user',
        'quiz',
        pending,
        completed,
        now,
      ),
    ).toEqual({
      userId: 'user',
      recordId: 'quiz',
      generationStatus: 'completed',
      generationAt: now,
    });
    expect(
      terminalExternalDiagramQuizGeneration(
        'user',
        'quiz',
        pending,
        { ...pending, generationStatus: 'failed' },
        now,
      )?.generationStatus,
    ).toBe('failed');
    expect(
      terminalExternalDiagramQuizGeneration(
        'user',
        'quiz',
        pending,
        pending,
        now,
      ),
    ).toBeNull();
    expect(
      terminalExternalDiagramQuizGeneration(
        'user',
        'quiz',
        completed,
        { ...completed, title: 'Edited' },
        now,
      ),
    ).toBeNull();
    expect(
      terminalExternalDiagramQuizGeneration(
        'user',
        'quiz',
        pending,
        { generationStatus: 'completed' },
        now,
      ),
    ).toBeNull();
  });
});

const draft: IDiagramQuizDraft = {
  title: 'Practice',
  questions: [
    {
      question: 'Which flow is correct?',
      diagrams: ['A', 'B', 'C', 'D'],
      correctAnswer: 2,
      hint: 'This hint is secret from blind judge',
    },
  ],
};

describe('blind quiz judge', () => {
  it('presents all four options in reproducible order without the key or hint', () => {
    const batch = buildBlindQuestionBatch(draft, 'artifact', 0, 1, {
      content: 'source',
    });
    const repeated = buildBlindQuestionBatch(draft, 'artifact', 0, 1, {
      content: 'source',
    });
    expect(batch).toEqual(repeated);
    expect(batch.keys[0].storedAnswer).toBe('C');
    expect(batch.keys[0].order.slice().sort()).toEqual([0, 1, 2, 3]);
    const payload = JSON.stringify(batch.messages);
    expect(payload).not.toContain('correctAnswer');
    expect(payload).not.toContain(draft.questions[0].hint);
    expect(payload).not.toContain('storedAnswer');
    expect(
      batch.questions[batch.keys[0].questionId].criteria.ambiguous,
    ).toBeDefined();
    expect(
      batch.questions[batch.keys[0].questionId].criteria.unclear,
    ).toBeDefined();
    expect(draft.questions[0].correctAnswer).toBe(2);
  });

  it('reports the tokens and cost of a call, keeping a free call at zero', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(
        Response.json({
          answers: {},
          usage: { input_tokens: 800, output_tokens: 40, cost: 0 },
        }),
      ),
    );
    try {
      expect(
        await requestEvaluationDecisions('test-key', 'test-judge', [], [], {}),
      ).toEqual({
        answers: {},
        inputTokens: 800,
        outputTokens: 40,
        costUsd: 0,
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('uses the same explicit item ID in evidence, instructions and answer keys', () => {
    const longerDraft = {
      ...draft,
      questions: Array.from({ length: 6 }, (_, index) => ({
        ...draft.questions[0],
        question: `Stem ${index + 1}`,
      })),
    };
    const batch = buildBlindQuestionBatch(longerDraft, 'artifact', 3, 6, {
      content: 'source',
    });
    expect(batch.keys.map((key) => key.questionIndex)).toEqual([3, 4, 5]);
    for (const [
      offset,
      { questionId, questionIndex },
    ] of batch.keys.entries()) {
      expect(JSON.parse(batch.messages[offset + 1].content)).toMatchObject({
        questionId,
        stem: `Stem ${questionIndex + 1}`,
      });
      expect(batch.questions[questionId].instructions).toContain(questionId);
      expect(batch.refs[offset + 1].questionIndex).toBe(questionIndex);
    }
  });

  it('detects changes to question content and key using the saved quiz fingerprint', () => {
    const changed = structuredClone(draft);
    changed.questions[0].correctAnswer = 3;
    expect(quizEvaluationHash(changed)).not.toBe(quizEvaluationHash(draft));
  });
});

const passed: IArtifactEvaluationResult = {
  verdict: 'pass',
  traceStatus: 'available',
  sourceStatus: 'original',
  questionCount: 1,
  optionCount: 4,
  gateFailures: [],
  sanitizerChanged: false,
  gatesChecked: true,
  questions: [
    {
      questionIndex: 0,
      storedAnswer: 'C',
      matches: true,
      answer: { choice: 'C', confidence: 0.8, evidence: [] },
    },
  ],
  quality: {},
  trajectory: {},
  inputTokens: 0,
  issues: [],
};

describe('evaluation verdicts', () => {
  it('requires review of model disagreement and incomplete evaluations, and reserves blockers for deterministic failures', () => {
    expect(resultVerdict(passed)).toBe('pass');
    expect(
      resultVerdict({
        ...passed,
        questions: [{ ...passed.questions[0], matches: false }],
      }),
    ).toBe('review');
    expect(resultVerdict({ ...passed, issues: ['Trace unavailable'] })).toBe(
      'review',
    );
    expect(
      resultVerdict({
        ...passed,
        gateFailures: [{ gateId: 'mermaidParse', severity: 'blocker' }],
      }),
    ).toBe('blocker');
    expect(
      resultVerdict({
        ...passed,
        questionCount: 0,
        gatesChecked: false,
        questions: [],
      }),
    ).toBe('unavailable');
  });
});
