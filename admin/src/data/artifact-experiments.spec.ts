import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  artifactExperimentSchema,
  DECISION_RUBRIC_CRITERIA,
  DEFAULT_ARTIFACT_EVALUATION_SETTINGS,
  type IArtifactExperiment,
} from '@shared-types';

vi.mock('server-only', () => ({}));
const fixture = vi.hoisted(() => {
  const docs = new Map<string, object>();
  const state = { isAdmin: true, created: 0 };
  const snapshot = (path: string) => ({
    id: path.slice(path.indexOf('/') + 1),
    data: () => docs.get(path),
  });
  const collection = (name: string) => {
    const query = {
      orderBy: () => query,
      limit: () => query,
      get: async () => ({
        docs: [...docs.keys()]
          .filter((path) => path.split('/').length === 2)
          .filter((path) => path.startsWith(`${name}/`))
          .sort((a, b) =>
            String(Reflect.get(docs.get(b) ?? {}, 'createdAt')).localeCompare(
              String(Reflect.get(docs.get(a) ?? {}, 'createdAt')),
            ),
          )
          .map(snapshot),
      }),
    };
    return {
      ...query,
      doc: (id = `new-${(state.created += 1)}`) => {
        const path = `${name}/${id}`;
        return {
          id,
          path,
          get: async () => snapshot(path),
          collection: (child: string) => ({
            get: async () => ({
              docs: [...docs.keys()]
                .filter((entry) => entry.startsWith(`${path}/${child}/`))
                .map(snapshot),
            }),
          }),
          set: async (data: object) => void docs.set(path, data),
        };
      },
    };
  };
  const db = {
    collection,
    getAll: async (...refs: { path?: string }[]) =>
      refs.flatMap(({ path }) => (path ? [snapshot(path)] : [])),
  };
  return { docs, state, db };
});
vi.mock('../auth/session', () => ({
  requireAdminSession: async () => {
    if (!fixture.state.isAdmin) throw new Error('Not an admin');
    return { uid: 'admin' };
  },
}));
vi.mock('../firebase/admin', () => ({
  getAdminFirestore: () => fixture.db,
}));

import {
  confirmExperiment,
  createExperiment,
  ExperimentError,
  listChangedChecks,
  listExperiments,
  listReviewedExperiments,
  readExperimentDetails,
} from './artifact-experiments';

const request = {
  model: 'typesafe/jev-1.16',
  wording: DECISION_RUBRIC_CRITERIA,
  repetitions: 5,
  budgetUsd: 1,
  note: '',
};
const reworded = { ...DECISION_RUBRIC_CRITERIA, hint_quality: 'My wording.' };

function seed(id: string, patch: Partial<IArtifactExperiment> = {}) {
  const experiment: IArtifactExperiment = {
    ...request,
    artifactKind: 'diagramQuiz',
    split: 'dev',
    createdBy: 'admin',
    createdAt: '2026-12-31T10:00:00Z',
    updatedAt: '2026-12-31T10:00:00Z',
    status: 'completed',
    caseIds: ['quiz-1'],
    answered: 1,
    costUsd: 0.2,
    attempts: 1,
    ...patch,
  };
  fixture.docs.set(`artifactExperiments/${id}`, experiment);
  fixture.docs.set(`artifactExperiments/${id}/reviews/0-quiz`, {
    quizKey: 'quiz',
    repetition: 0,
    answers: [{ caseId: 'quiz-1', checks: { unique_answer: 'fail' } }],
  });
}
const stored = (id: string) =>
  artifactExperimentSchema.parse(fixture.docs.get(`artifactExperiments/${id}`));

beforeEach(() => {
  fixture.docs.clear();
  fixture.state.isAdmin = true;
  fixture.docs.set(
    'adminSettings/artifactEvaluationSettings',
    DEFAULT_ARTIFACT_EVALUATION_SETTINGS,
  );
});

describe('starting an experiment', () => {
  it('queues it on the dev split, whatever else is sent along', async () => {
    const id = await createExperiment({
      ...request,
      split: 'test',
      status: 'completed',
      costUsd: 5,
    });
    expect(stored(id)).toMatchObject({
      ...request,
      split: 'dev',
      status: 'queued',
      costUsd: 0,
      createdBy: 'admin',
    });
  });

  it('refuses what a worker could not run', async () => {
    for (const change of [
      { model: 'jev' },
      { repetitions: 11 },
      { repetitions: 0 },
      { budgetUsd: 11 },
      { budgetUsd: 0 },
      { wording: { hint_quality: 'Only this one.' } },
      { wording: { ...reworded, hint_quality: ' ' } },
    ])
      await expect(createExperiment({ ...request, ...change })).rejects.toThrow(
        ExperimentError,
      );
    expect(await listExperiments()).toEqual([]);
  });

  it('is for admins only', async () => {
    seed('dev');
    fixture.state.isAdmin = false;
    for (const call of [
      () => createExperiment(request),
      () => confirmExperiment('dev'),
      () => listExperiments(),
      () => listReviewedExperiments(),
      () => readExperimentDetails('dev'),
    ])
      await expect(call()).rejects.toThrow('Not an admin');
  });
});

describe('confirming an experiment', () => {
  it('repeats it on the test split without its answers', async () => {
    seed('dev', { wording: reworded, budgetUsd: 2, note: 'Hints' });
    const id = await confirmExperiment('dev');
    expect(stored(id)).toMatchObject({
      split: 'test',
      confirms: 'dev',
      status: 'queued',
      wording: reworded,
      repetitions: 5,
      budgetUsd: 2,
      caseIds: [],
      answered: 0,
      costUsd: 0,
    });
  });

  it('needs a completed dev experiment', async () => {
    seed('stopped', { status: 'stopped' });
    seed('running', { status: 'running' });
    seed('test', { split: 'test' });
    for (const id of ['stopped', 'running', 'test', 'missing', 'a/b'])
      await expect(confirmExperiment(id)).rejects.toThrow(ExperimentError);
  });
});

describe('the baseline', () => {
  it('is the latest completed experiment with the live reviewer and wording', async () => {
    seed('this', { createdAt: '2026-12-31T20:00:00Z', wording: reworded });
    seed('old', { createdAt: '2026-12-31T11:00:00Z' });
    seed('live', { createdAt: '2026-12-31T12:00:00Z' });
    seed('stopped', { createdAt: '2026-12-31T13:00:00Z', status: 'stopped' });
    seed('reworded', { createdAt: '2026-12-31T14:00:00Z', wording: reworded });
    seed('model', { createdAt: '2026-12-31T15:00:00Z', model: 'x/y' });
    seed('split', { createdAt: '2026-12-31T16:00:00Z', split: 'test' });
    seed('failed', { createdAt: '2026-12-31T17:00:00Z', status: 'failed' });
    const details = await readExperimentDetails('this');
    expect(details?.baseline?.id).toBe('live');
    expect(details?.baselines.map(({ id }) => id)).toEqual([
      'model',
      'reworded',
      'stopped',
      'live',
      'old',
    ]);
    expect(details?.testExperimentCount).toBe(1);
    const other = await readExperimentDetails('this', 'reworded');
    expect(other?.baseline?.id).toBe('reworded');
    // An unknown one falls back to the live reviewer.
    const unknown = await readExperimentDetails('this', 'split');
    expect(unknown?.baseline?.id).toBe('live');
  });

  it('is missing until the live reviewer has been tried', async () => {
    seed('this');
    expect((await readExperimentDetails('this'))?.baseline).toBeUndefined();
    expect(await readExperimentDetails('missing')).toBeUndefined();
  });
});

it('reads the answers of an experiment once it has ended', async () => {
  seed('ended', { createdAt: '2026-12-31T12:00:00Z' });
  seed('running', { createdAt: '2026-12-31T11:00:00Z', status: 'running' });
  expect(
    (await listReviewedExperiments()).map(({ id, reviews }) => [
      id,
      reviews.length,
    ]),
  ).toEqual([
    ['ended', 1],
    ['running', 0],
  ]);
  const details = await readExperimentDetails('running');
  expect(details?.experiment.reviews).toEqual([]);
  expect(details?.baseline?.reviews).toHaveLength(1);
});

it('leaves out questions whose label is being removed', async () => {
  seed('this', { caseIds: ['quiz-1', 'quiz-2', 'quiz-3'] });
  const goldenCase = {
    evaluationId: 'evaluation',
    quizTitle: 'Quiz',
    questionIndex: 0,
    checks: { unique_answer: 'fail' },
    content: {
      question: {
        question: 'Which?',
        diagrams: ['A', 'B', 'C', 'D'],
        correctAnswer: 0,
      },
    },
  };
  fixture.docs.set('artifactGoldenCases/quiz-1', goldenCase);
  fixture.docs.set('artifactGoldenCases/quiz-2', {
    ...goldenCase,
    removedAt: '2026-12-31T00:00:00Z',
  });
  const details = await readExperimentDetails('this');
  expect([...(details?.labels ?? [])]).toEqual([
    ['quiz-1', { unique_answer: 'fail' }],
  ]);
  expect(details?.questions.get('quiz-1')?.content.question.question).toBe(
    'Which?',
  );
});

it('names the checks with other wording than the model is shipped with', () => {
  expect(listChangedChecks(request)).toEqual([]);
  expect(listChangedChecks({ ...request, wording: reworded })).toEqual([
    'hint_quality',
  ]);
  // A chat model is shipped with other wording for three checks.
  expect(
    listChangedChecks({ ...request, model: 'openai/gpt-oss-120b' }),
  ).toEqual(['distractor_quality', 'visual_clues', 'instruction_adherence']);
});
