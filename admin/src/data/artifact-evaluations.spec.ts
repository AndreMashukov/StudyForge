import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import {
  ARTIFACT_EVALUATION_RUBRIC,
  DEFAULT_ARTIFACT_RUBRIC_MODEL,
  serializeArtifactEvaluationQuiz,
  artifactEvaluationSchema,
} from '@shared-types';

vi.mock('server-only', () => ({}));
vi.mock('../auth/session', () => ({
  requireAdminSession: async () => ({ uid: 'admin' }),
}));
const fixture = vi.hoisted(() => {
  const docs = new Map<string, Record<string, unknown>>();
  const writes: string[] = [];
  function ref(path: string) {
    return {
      path,
      get: async () => snap(path),
      collection: (name: string) => collection(`${path}/${name}`),
      set: async (data: Record<string, unknown>) => {
        writes.push(path);
        docs.set(path, data);
      },
      create: async (data: Record<string, unknown>) => {
        writes.push(path);
        docs.set(path, data);
      },
    };
  }
  function snap(path: string) {
    const data = docs.get(path);
    const segments = path.split('/');
    return {
      exists: Boolean(data),
      data: () => data,
      id: segments[segments.length - 1],
      ref: { parent: { parent: { id: segments[1] } } },
      get: (key: string) => {
        let value: unknown = data;
        for (const part of key.split('.')) {
          if (typeof value !== 'object' || value === null) return undefined;
          value = Reflect.get(value, part);
        }
        return value;
      },
    };
  }
  function collection(path: string) {
    const snapshots = () =>
      [...docs.keys()].filter((key) => key.startsWith(`${path}/`)).map(snap);
    return {
      doc: (id: string) => ref(`${path}/${id}`),
      select: () => ({ get: async () => ({ docs: snapshots() }) }),
      where: (field: string, _operator: '==', value: unknown) => ({
        select: () => ({
          get: async () => ({
            docs: snapshots().filter((doc) => doc.get(field) === value),
          }),
        }),
      }),
    };
  }
  const db = {
    collection,
    collectionGroup: (name: string) => ({
      select: () => ({
        get: async () => ({
          docs: [...docs.keys()]
            .filter((key) => key.split('/').at(-2) === name)
            .map(snap),
        }),
      }),
    }),
    runTransaction: async (
      handler: (tx: {
        get: typeof get;
        create: typeof create;
      }) => Promise<unknown>,
    ) => handler({ get, create }),
  };
  function get(document: ReturnType<typeof ref>) {
    return document.get();
  }
  function create(
    document: ReturnType<typeof ref>,
    data: Record<string, unknown>,
  ) {
    return document.create(data);
  }
  return { docs, writes, db };
});
vi.mock('../firebase/admin', () => ({ getAdminFirestore: () => fixture.db }));
import {
  readArtifactEvaluation,
  readArtifactEvaluationSettings,
  saveArtifactEvaluationSettings,
  queueArtifactReevaluation,
  readArtifactEvaluationCoverage,
  selectEvaluationResultsForMetrics,
} from './artifact-evaluations';

const now = '2026-12-23T00:00:00Z';
const quiz = {
  title: 'Quiz',
  questions: [
    { question: 'Which?', diagrams: ['A', 'B', 'C', 'D'], correctAnswer: 0 },
  ],
  generationStatus: 'completed',
  createdAt: now,
  generationModel: 'generator',
};
const hash = createHash('sha256')
  .update(serializeArtifactEvaluationQuiz(quiz))
  .digest('hex');
const evaluation = {
  artifactKind: 'diagramQuiz',
  userId: 'user',
  recordId: 'quiz',
  generationStatus: 'completed',
  rubricVersion: ARTIFACT_EVALUATION_RUBRIC,
  status: 'completed',
  createdAt: now,
  updatedAt: now,
  generationAt: now,
  attempts: 1,
  result: {
    verdict: 'pass',
    traceStatus: 'available',
    sourceStatus: 'original',
    quizHash: hash,
    questionCount: 1,
    optionCount: 4,
    gateFailures: [],
    sanitizerChanged: false,
    gatesChecked: true,
    questions: [],
    quality: {},
    trajectory: {},
    inputTokens: 1,
    issues: [],
  },
};
beforeEach(() => {
  fixture.docs.clear();
  fixture.writes.length = 0;
  fixture.docs.set('artifactEvaluations/eval', evaluation);
  fixture.docs.set('adminSettings/artifactEvaluationSettings', {
    enabled: true,
    judgeModel: 'langchain/raven-1:free',
    maxDailyRequests: 100,
  });
});

describe('rubric reviewer settings', () => {
  it('defaults legacy settings without changing the evaluation switch or budget', async () => {
    expect(await readArtifactEvaluationSettings()).toMatchObject({
      enabled: true,
      rubricModel: DEFAULT_ARTIFACT_RUBRIC_MODEL,
      maxDailyRequests: 100,
    });
  });

  it('saves a selected reviewer independently of the blind answer judge', async () => {
    const previous = await readArtifactEvaluationSettings();
    await saveArtifactEvaluationSettings({
      ...previous,
      rubricModel: '  openai/gpt-oss-120b  ',
    });
    expect(await readArtifactEvaluationSettings()).toEqual({
      ...previous,
      rubricModel: 'openai/gpt-oss-120b',
    });
    await expect(saveArtifactEvaluationSettings({
      ...previous, rubricModel: ' ',
    })).rejects.toThrow();
    expect((await readArtifactEvaluationSettings()).rubricModel).toBe('openai/gpt-oss-120b');
  });
});

describe('admin evaluation history', () => {
  it('distinguishes deleted quizzes from modified quizzes and refuses to queue a deleted quiz', async () => {
    expect(await readArtifactEvaluation('eval')).toMatchObject({
      quizMissing: true,
      quizChanged: false,
      quiz: null,
    });
    await expect(queueArtifactReevaluation('eval')).rejects.toThrow('deleted');
    expect(fixture.writes).toHaveLength(0);
    fixture.docs.set('users/user/diagramQuizzes/quiz', { ...quiz });
    expect(await readArtifactEvaluation('eval')).toMatchObject({
      quizMissing: false,
      quizChanged: false,
    });
    fixture.docs.set('users/user/diagramQuizzes/quiz', {
      ...quiz,
      title: 'Updated',
    });
    expect(await readArtifactEvaluation('eval')).toMatchObject({
      quizMissing: false,
      quizChanged: true,
    });
  });
  it('keeps the historical result in quality metrics after a missing-quiz re-evaluation', () => {
    const previous = {
      ...artifactEvaluationSchema.parse(evaluation),
      id: 'eval',
    };
    if (!previous.result) throw new Error('Expected historical result');
    const deleted = {
      ...previous,
      id: 'new',
      createdAt: '2026-12-24T00:00:00Z',
      result: {
        ...previous.result,
        verdict: 'unavailable' as const,
        questionCount: 0,
      },
    };
    const pending = {
      ...deleted,
      id: 'pending',
      status: 'queued' as const,
      result: undefined,
    };
    expect(
      selectEvaluationResultsForMetrics([previous, deleted, pending]).map(
        (row) => row.id,
      ),
    ).toEqual(['eval']);
    const blocker = {
      ...deleted,
      result: { ...deleted.result, verdict: 'blocker' as const },
    };
    expect(
      selectEvaluationResultsForMetrics([previous, blocker]).map(
        (row) => row.id,
      ),
    ).toEqual(['new']);
  });
  it('includes unevaluated terminal quizzes in coverage and excludes pending and deleted records', async () => {
    fixture.docs.set('users/user/diagramQuizzes/quiz', quiz);
    fixture.docs.set('users/user/diagramQuizzes/external-quiz', {
      ...quiz,
      generationOrigin: 'externalApi',
    });
    fixture.docs.set('users/user/diagramQuizzes/pending', {
      ...quiz,
      generationStatus: 'pending',
    });
    fixture.docs.set('artifactEvaluations/legacy', {
      ...evaluation,
      recordId: 'external-quiz',
      rubricVersion: 'diagram-quiz-v1',
    });
    fixture.docs.set('artifactEvaluations/deleted', {
      ...evaluation,
      recordId: 'deleted',
    });
    expect(await readArtifactEvaluationCoverage({})).toMatchObject({
      eligible: 2,
      requested: 1,
      evaluated: 1,
    });
    expect(
      await readArtifactEvaluationCoverage({ from: '2027-01-01' }),
    ).toMatchObject({ eligible: 0, evaluated: 0 });
  });
});
