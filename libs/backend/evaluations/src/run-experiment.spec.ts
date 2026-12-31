import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  artifactExperimentReviewSchema,
  artifactExperimentSchema,
  experimentReviewId,
  type IArtifactExperiment,
  type IArtifactExperimentReview,
} from '@shared-types/artifact-experiments';
import type { IArtifactGoldenCase } from '@shared-types/artifact-golden-cases';
import { DECISION_RUBRIC_CRITERIA } from '@shared-types/diagram-quiz-rubric-wording';

const fixture = vi.hoisted(() => {
  const docs = new Map<string, object>();
  const read = (value: unknown, field: string): unknown =>
    field
      .split('.')
      .reduce<unknown>(
        (part, key) =>
          typeof part === 'object' && part !== null
            ? Reflect.get(part, key)
            : undefined,
        value,
      );
  const snapshot = (path: string) => ({
    id: path.slice(path.indexOf('/') + 1),
    data: () => docs.get(path),
    get: (field: string) => read(docs.get(path), field),
  });
  const ref = (path: string) => ({
    path,
    get: async () => snapshot(path),
    collection: (name: string) => collection(`${path}/${name}`),
  });
  const collection = (name: string) => ({
    doc: (id: string): object => ref(`${name}/${id}`),
    get: async () => ({
      docs: [...docs.keys()]
        .filter((path) => path.startsWith(`${name}/`))
        .map(snapshot),
    }),
    where: (field: string, _operator: string, value: unknown) => {
      const query = {
        select: () => query,
        limit: () => query,
        get: async () => ({
          docs: [...docs]
            .filter(
              ([path, data]) =>
                path.startsWith(`${name}/`) && read(data, field) === value,
            )
            .map(([path]) => snapshot(path)),
        }),
      };
      return query;
    },
  });
  const db = {
    collection,
    getAll: async (...refs: { path: string }[]) =>
      refs.map(({ path }) => snapshot(path)),
    runTransaction: async (handler: (transaction: object) => unknown) =>
      handler({
        get: (target: { get: () => Promise<unknown> }) => target.get(),
        update: ({ path }: { path: string }, data: object) =>
          void docs.set(path, { ...docs.get(path), ...data }),
        set: ({ path }: { path: string }, data: object) =>
          void docs.set(path, data),
      }),
  };

  interface IProject {
    id: string;
    name: string;
    extra: { metadata: Record<string, unknown> };
  }
  const langsmith = {
    isDown: false,
    projects: new Map<string, IProject>(),
    exampleIds: new Array<string>(),
  };
  class Client {
    async *listProjects() {
      if (langsmith.isDown) throw new Error('LangSmith is down');
      yield* langsmith.projects.values();
    }
    async deleteProject({ projectId }: { projectId: string }) {
      langsmith.projects.delete(projectId);
    }
    async *listExamples() {
      for (const id of langsmith.exampleIds) yield { id };
    }
    async getDatasetUrl() {
      return 'https://langsmith.example/dataset';
    }
  }
  const recordExperiment = vi.fn(
    async ({ metadata }: { metadata: Record<string, unknown> }) => {
      const id = `project-${langsmith.projects.size + 1}`;
      langsmith.projects.set(id, { id, name: id, extra: { metadata } });
      return id;
    },
  );
  return { docs, db, langsmith, Client, recordExperiment, enqueue: vi.fn() };
});
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => fixture.db,
}));
vi.mock('firebase-admin/functions', () => ({
  getFunctions: () => ({ taskQueue: () => ({ enqueue: fixture.enqueue }) }),
}));
vi.mock('langsmith', () => ({ Client: fixture.Client }));
vi.mock('./experiment-recorder', () => ({
  recordExperiment: fixture.recordExperiment,
}));

import { deterministicUuid } from './deterministic-uuid';
import { reconcileArtifactExperiments } from './experiment-store';
import { processExperiment } from './run-experiment';

const PATH = 'artifactExperiments/exp';
const keys = { openRouter: 'or-key', langsmith: 'ls-key' };
const run = () => processExperiment('exp', keys);

function stored(): IArtifactExperiment {
  return artifactExperimentSchema.parse(fixture.docs.get(PATH));
}

function storedReviews(): IArtifactExperimentReview[] {
  return [...fixture.docs]
    .filter(([path]) => path.startsWith(`${PATH}/reviews/`))
    .map(([, data]) => artifactExperimentReviewSchema.parse(data));
}

function seedReview(review: IArtifactExperimentReview) {
  fixture.docs.set(`${PATH}/reviews/${experimentReviewId(review)}`, review);
}

function seedExperiment(patch: Partial<IArtifactExperiment> = {}) {
  const experiment: IArtifactExperiment = {
    artifactKind: 'diagramQuiz',
    model: 'typesafe/jev-1.16',
    wording: DECISION_RUBRIC_CRITERIA,
    repetitions: 2,
    budgetUsd: 1,
    note: '',
    split: 'dev',
    createdBy: 'admin',
    createdAt: '2026-12-31T00:00:00Z',
    updatedAt: '2026-12-31T00:00:00Z',
    status: 'queued',
    caseIds: [],
    answered: 0,
    costUsd: 0,
    attempts: 0,
    ...patch,
  };
  fixture.docs.set(PATH, experiment);
}

function seedCase(id: string, patch: Partial<IArtifactGoldenCase> = {}) {
  const goldenCase: IArtifactGoldenCase = {
    artifactKind: 'diagramQuiz',
    userId: 'learner',
    recordId: 'record',
    lessonKeys: ['lesson'],
    evaluationId: 'evaluation',
    quizTitle: 'Handshakes',
    questionIndex: Number(id.split('-')[1]) - 1,
    content: {
      question: {
        question: `Question ${id}?`,
        diagrams: ['A', 'B', 'C', 'D'],
        correctAnswer: 0,
        hint: 'Look closely.',
      },
      lessons: [
        {
          title: 'Lesson',
          content: 'The client sends a SYN segment first.',
          contentFormat: 'markdown',
        },
      ],
      instructions: 'Use short labels.',
    },
    split: 'dev',
    label: {
      rightOptions: ['A'],
      tooEasyOptions: [],
      giveawayOptions: [],
      badHint: false,
      breaksInstructions: false,
      unclearQuestion: false,
      note: '',
    },
    checks: { unique_answer: 'pass' },
    labeledBy: 'admin',
    labeledAt: '2026-12-31T00:00:00Z',
    version: '1',
    syncedVersion: '1',
    ...patch,
  };
  fixture.docs.set(`artifactGoldenCases/${id}`, goldenCase);
  const exampleId = deterministicUuid(id);
  if (!fixture.langsmith.exampleIds.includes(exampleId))
    fixture.langsmith.exampleIds.push(exampleId);
}

/** Replies to each request about one question. Costs a cent each. */
function stubReviewer(
  reply: (stem: string, request: number) => Response | undefined = () =>
    undefined,
) {
  const stems: string[] = [];
  const bodies: { questions: Record<string, { instructions: string }> }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      const { stem } = JSON.parse(body.state[0].content);
      stems.push(stem);
      bodies.push(body);
      return (
        reply(stem, stems.length) ??
        Response.json({
          answers: Object.fromEntries(
            Object.keys(body.questions).map((check) => [
              check,
              { type: 'noul', noul: 0.2 },
            ]),
          ),
          usage: { cost: 0.01 },
        })
      );
    }),
  );
  return { stems, bodies };
}

/** Finishes the waits between attempts at once. */
async function withoutWaiting<T>(work: Promise<T>): Promise<T> {
  const settled = work.then(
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
  fixture.docs.clear();
  fixture.enqueue.mockReset();
  fixture.recordExperiment.mockClear();
  fixture.langsmith.isDown = false;
  fixture.langsmith.projects.clear();
  fixture.langsmith.exampleIds.length = 0;
  seedCase('a-1');
  seedCase('a-2');
  seedCase('b-1');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('running an experiment', () => {
  it('reviews every labeled question of the split once per repetition', async () => {
    seedCase('c-1', { split: 'test' });
    seedCase('d-1', { removedAt: '2026-12-31T00:00:00Z' });
    // The labeler could not tell which options are right.
    seedCase('e-1', { checks: {} });
    seedExperiment({
      wording: { ...DECISION_RUBRIC_CRITERIA, hint_quality: 'My wording.' },
    });
    const { stems, bodies } = stubReviewer();
    await withoutWaiting(run());
    expect(stems).toHaveLength(6);
    expect(bodies[0].questions.hint_quality.instructions).toContain(
      'My wording.',
    );
    const experiment = stored();
    expect(experiment).toMatchObject({
      status: 'completed',
      caseIds: ['a-1', 'a-2', 'b-1'],
      copy: { status: 'pending' },
      answered: 6,
    });
    expect(experiment.costUsd).toBeCloseTo(0.06);
    // All answers together could outgrow the limit of one document.
    expect(fixture.docs.get(PATH)).not.toHaveProperty('reviews');
    expect(
      storedReviews().map(({ quizKey, repetition }) => [quizKey, repetition]),
    ).toEqual([
      ['a', 0],
      ['b', 0],
      ['a', 1],
      ['b', 1],
    ]);
    expect(storedReviews()[0].answers[1]).toMatchObject({
      caseId: 'a-2',
      checks: { unique_answer: 'pass' },
      probabilities: { unique_answer: 0.2 },
    });
  });

  it('does only what is missing when a task is repeated', async () => {
    seedExperiment({
      status: 'running',
      leaseUntil: Date.now() - 1,
      caseIds: ['a-1', 'a-2', 'b-1'],
      costUsd: 0.5,
      attempts: 1,
      repetitions: 1,
      answered: 1,
    });
    seedReview({
      quizKey: 'a',
      repetition: 0,
      answers: [{ caseId: 'a-1', checks: { unique_answer: 'fail' } }],
    });
    const { stems } = stubReviewer();
    await withoutWaiting(run());
    expect(stems).toEqual(['Question b-1?']);
    expect(stored().status).toBe('completed');
    expect(stored().costUsd).toBeCloseTo(0.51);
    expect(stored().answered).toBe(2);
    expect(storedReviews()).toHaveLength(2);
  });

  it('leaves an experiment alone that another worker is on', async () => {
    seedExperiment({ status: 'running', leaseUntil: Date.now() + 1000 });
    const { stems } = stubReviewer();
    await withoutWaiting(run());
    expect(stems).toEqual([]);
    expect(stored().status).toBe('running');
  });

  it('stops at the spending limit, which counts unusable replies too', async () => {
    seedExperiment({ budgetUsd: 0.05 });
    // The first quiz is answered. The reply about the second has a cost but no answers.
    const { stems } = stubReviewer((stem) =>
      stem === 'Question b-1?'
        ? Response.json({ usage: { cost: 0.02 } })
        : undefined,
    );
    await withoutWaiting(run());
    // Four attempts, each with one retry of the failed question.
    expect(stems.filter((stem) => stem === 'Question b-1?')).toHaveLength(8);
    expect(stored()).toMatchObject({
      status: 'stopped',
      copy: { status: 'pending' },
    });
    expect(stored().costUsd).toBeCloseTo(0.18);
    expect(storedReviews()[1]).toMatchObject({
      quizKey: 'b',
      answers: [],
      problem: 'Invalid evaluator response',
    });
  });

  it('ends at once when the provider refuses the request', async () => {
    seedExperiment();
    const { stems } = stubReviewer(() => new Response('', { status: 404 }));
    await withoutWaiting(run());
    // Both questions of the first quiz, and the decision reviewer's own retry.
    expect(stems).toHaveLength(4);
    expect(stored().status).toBe('failed');
    expect(stored().error).toContain('HTTP 404');
    expect(stored().copy).toBeUndefined();
  });

  it('fails after one repetition without any answer', async () => {
    seedExperiment();
    stubReviewer(() => new Response('', { status: 503 }));
    await withoutWaiting(run());
    expect(stored()).toMatchObject({ status: 'failed' });
    expect(stored().error).toContain('HTTP 503');
    expect(storedReviews().map(({ repetition }) => repetition)).toEqual([0, 0]);
  });

  it('hands over to a new task when time runs out', async () => {
    seedExperiment();
    stubReviewer(() => {
      vi.setSystemTime(Date.now() + 7 * 60_000);
      return undefined;
    });
    await withoutWaiting(run());
    expect(stored()).toMatchObject({ status: 'queued', attempts: 0 });
    expect(storedReviews()).toHaveLength(1);
    const [[payload, options]] = fixture.enqueue.mock.calls;
    expect(payload).toEqual({ experimentId: 'exp' });
    expect(options.id).toMatch(/^exp-run-/);
    // The next tasks finish it.
    for (let task = 0; task < 3; task += 1) await withoutWaiting(run());
    expect(stored()).toMatchObject({ status: 'completed' });
    expect(storedReviews()).toHaveLength(4);
  });

  it('gives up after four unexpected errors', async () => {
    seedExperiment();
    stubReviewer();
    const { getAll } = fixture.db;
    fixture.db.getAll = async () => {
      throw new Error('Firestore is down');
    };
    try {
      for (let task = 0; task < 3; task += 1)
        await expect(withoutWaiting(run())).rejects.toThrow();
      expect(stored().status).toBe('queued');
      await withoutWaiting(run());
    } finally {
      fixture.db.getAll = getAll;
    }
    expect(stored()).toMatchObject({
      status: 'failed',
      error: 'The experiment failed unexpectedly.',
    });
  });

  it('leaves out a question whose label is removed on the way', async () => {
    seedExperiment({ caseIds: ['a-1', 'a-2', 'b-1'], repetitions: 1 });
    fixture.docs.delete('artifactGoldenCases/a-2');
    const { stems } = stubReviewer();
    await withoutWaiting(run());
    expect(stems).toEqual(['Question a-1?', 'Question b-1?']);
    expect(stored().status).toBe('completed');
  });
});

describe('copying an experiment to LangSmith', () => {
  const ended = {
    status: 'completed' as const,
    caseIds: ['a-1'],
    repetitions: 1,
    answered: 1,
    copy: { status: 'pending' as const, attempts: 0 },
  };
  const review: IArtifactExperimentReview = {
    quizKey: 'a',
    repetition: 0,
    answers: [{ caseId: 'a-1', checks: { unique_answer: 'fail' } }],
  };
  beforeEach(() => seedReview(review));

  it('keeps the answers and tries again after a failure', async () => {
    seedExperiment(ended);
    fixture.langsmith.isDown = true;
    await withoutWaiting(run());
    expect(stored().copy).toEqual({ status: 'pending', attempts: 1 });
    expect(storedReviews()).toEqual([review]);
    fixture.langsmith.isDown = false;
    await withoutWaiting(run());
    expect(stored().copy).toEqual({
      status: 'copied',
      attempts: 2,
      url: 'https://langsmith.example/dataset/compare?selectedSessions=project-1',
    });
    // Nothing is left to do.
    await withoutWaiting(run());
    expect(fixture.recordExperiment).toHaveBeenCalledTimes(1);
  });

  it('replaces what an earlier attempt left, and nothing else', async () => {
    seedExperiment(ended);
    for (const [id, experimentId] of [
      ['left-over', 'exp'],
      ['other', 'another'],
      ['script', undefined],
    ] as const)
      fixture.langsmith.projects.set(id, {
        id,
        name: id,
        extra: { metadata: { experimentId } },
      });
    await withoutWaiting(run());
    expect([...fixture.langsmith.projects.keys()]).toEqual([
      'other',
      'script',
      'project-3',
    ]);
  });

  it('waits until LangSmith has the current label of every question', async () => {
    seedExperiment({ ...ended, caseIds: ['a-1', 'a-2'] });
    seedCase('a-2', { version: '2' });
    await withoutWaiting(run());
    expect(stored().copy).toEqual({ status: 'pending', attempts: 1 });
    expect(fixture.recordExperiment).not.toHaveBeenCalled();
    seedCase('a-2', { version: '2', syncedVersion: '2' });
    await withoutWaiting(run());
    expect(stored().copy?.status).toBe('copied');
    expect(fixture.recordExperiment.mock.calls[0][0]).toMatchObject({
      examples: [
        { id: deterministicUuid('a-1') },
        { id: deterministicUuid('a-2') },
      ],
    });
  });

  it('does not copy while a labeled question is missing from the dataset', async () => {
    seedExperiment({ ...ended, caseIds: ['a-1', 'a-2'] });
    fixture.langsmith.exampleIds.splice(1, 1);
    await withoutWaiting(run());
    expect(stored().copy).toEqual({ status: 'pending', attempts: 1 });
    expect(fixture.recordExperiment).not.toHaveBeenCalled();
  });

  it('does not wait for questions whose label was removed', async () => {
    seedExperiment({ ...ended, caseIds: ['a-1', 'a-2', 'b-1', 'gone-1'] });
    // On its way out of LangSmith, and without a check since it was corrected.
    seedCase('a-2', { removedAt: '2026-12-31T00:00:00Z', version: '2' });
    seedCase('b-1', { checks: {}, version: '2' });
    await withoutWaiting(run());
    expect(stored().copy?.status).toBe('copied');
    expect(fixture.recordExperiment.mock.calls[0][0]).toMatchObject({
      examples: [{ id: deterministicUuid('a-1') }],
    });
  });
});

describe('reconcileArtifactExperiments', () => {
  it('enqueues what is stuck and leaves running work alone', async () => {
    const enqueuedIds = async (patch: Partial<IArtifactExperiment>) => {
      fixture.enqueue.mockReset();
      seedExperiment(patch);
      await reconcileArtifactExperiments();
      return fixture.enqueue.mock.calls.map(
        ([{ experimentId }]) => experimentId,
      );
    };
    const now = Date.now();
    expect(await enqueuedIds({})).toEqual(['exp']);
    expect(
      await enqueuedIds({ status: 'running', leaseUntil: now + 1000 }),
    ).toEqual([]);
    expect(
      await enqueuedIds({ status: 'running', leaseUntil: now - 1 }),
    ).toEqual(['exp']);
    expect(
      await enqueuedIds({
        status: 'completed',
        copy: { status: 'pending', attempts: 1 },
      }),
    ).toEqual(['exp']);
    expect(await enqueuedIds({ status: 'completed' })).toEqual([]);
  });
});
