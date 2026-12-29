import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import {
  DEFAULT_ARTIFACT_EVALUATION_SETTINGS,
  DEFAULT_ARTIFACT_RUBRIC_MODEL,
  artifactEvaluationIdentity,
  type IArtifactEvaluationResult,
} from '@shared-types/artifact-evaluations';

const fixture = vi.hoisted(() => {
  const docs = new Map<string, object>();
  const writes: string[] = [];
  function ref(path: string) {
    return { path, get: async () => snapshot(path) };
  }
  function snapshot(path: string) {
    const data = docs.get(path);
    return {
      exists: Boolean(data),
      data: () => data,
      get: (key: string) => data && Reflect.get(data, key),
    };
  }
  const transaction = {
    get: async (document: { path: string }) => snapshot(document.path),
    create: (document: { path: string }, data: object) => {
      writes.push(document.path);
      docs.set(document.path, data);
    },
    update: (document: { path: string }, data: object) => {
      writes.push(document.path);
      docs.set(document.path, { ...docs.get(document.path), ...data });
    },
    set: (document: { path: string }, data: object) => {
      writes.push(document.path);
      docs.set(document.path, data);
    },
  };
  const firestore = {
    collection: (collection: string) => ({
      doc: (id: string) => ref(`${collection}/${id}`),
      where: (field: string, operator: string, value: unknown) => ({
        limit: () => ({
          get: async () => ({
            docs: [...docs.entries()]
              .filter(
                ([path, data]) =>
                  path.startsWith(`${collection}/`) &&
                  (operator === 'in' && Array.isArray(value)
                    ? value.includes(Reflect.get(data, field))
                    : Reflect.get(data, field) === value),
              )
              .map(([path]) => ({ ...snapshot(path), id: path.split('/')[1] })),
          }),
        }),
      }),
    }),
    runTransaction: (handler: (tx: typeof transaction) => Promise<unknown>) =>
      handler(transaction),
  };
  const enqueue = vi.fn();
  return { docs, writes, firestore, enqueue };
});
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => fixture.firestore,
}));
vi.mock('firebase-admin/functions', () => ({
  getFunctions: () => ({ taskQueue: () => ({ enqueue: fixture.enqueue }) }),
}));

import {
  claimEvaluation,
  claimEvaluationFeedback,
  finishEvaluationFeedback,
  reconcileArtifactEvaluations,
  MAX_FEEDBACK_ATTEMPTS,
  requestTerminalEvaluation,
  reserveEvaluationRequests,
  updateClaimedEvaluation,
  EvaluationBudgetExceeded,
} from './evaluation-store';

const settings = {
  ...DEFAULT_ARTIFACT_EVALUATION_SETTINGS,
  enabled: true,
  maxDailyRequests: 3,
};
const generation = {
  userId: 'user',
  jobId: 'generation',
  recordId: 'quiz',
  generationStatus: 'completed' as const,
  generationAt: '2026-12-23T00:00:00Z',
};

beforeEach(() => {
  fixture.docs.clear();
  fixture.writes.length = 0;
  fixture.enqueue.mockReset();
  fixture.docs.set('adminSettings/artifactEvaluationSettings', settings);
});

afterEach(() => vi.useRealTimers());

describe('isolated evaluation storage', () => {
  it('is disabled by default and creates one evaluation for repeated terminal events', async () => {
    fixture.docs.delete('adminSettings/artifactEvaluationSettings');
    await requestTerminalEvaluation(generation);
    expect(fixture.writes).toEqual([]);
    fixture.docs.set('adminSettings/artifactEvaluationSettings', settings);
    await requestTerminalEvaluation(generation);
    await requestTerminalEvaluation(generation);
    expect(fixture.writes).toHaveLength(1);
    expect(fixture.writes[0]).toMatch(/^artifactEvaluations\//);
  });

  it('pins both configured models at first claim and retains them on ordinary retries', async () => {
    await requestTerminalEvaluation(generation);
    const id = fixture.writes[0].split('/')[1];
    const selected = {
      ...settings,
      judgeModel: 'langchain/raven-1',
      rubricModel: 'openai/gpt-oss-120b',
    };
    const first = await claimEvaluation(id, selected);
    if (!first) throw new Error('Expected evaluation claim');
    expect(first.evaluation).toMatchObject({
      model: selected.judgeModel,
      rubricModel: selected.rubricModel,
    });

    await updateClaimedEvaluation(id, first.executionId, {
      status: 'queued',
      leaseUntil: 0,
    });
    const retry = await claimEvaluation(id, settings);
    expect(retry?.evaluation).toMatchObject({
      model: selected.judgeModel,
      rubricModel: selected.rubricModel,
    });

    await requestTerminalEvaluation({ ...generation, jobId: 'next-job' });
    const nextId = createHash('sha256')
      .update(artifactEvaluationIdentity(
        generation.userId, generation.recordId, 'next-job',
      ))
      .digest('hex');
    expect((await claimEvaluation(nextId, settings))?.evaluation).toMatchObject({
      model: settings.judgeModel,
      rubricModel: DEFAULT_ARTIFACT_RUBRIC_MODEL,
    });
  });

  it('refreshes both pinned models when a budget-deferred evaluation becomes eligible', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-23T12:00:00Z'));
    await requestTerminalEvaluation(generation);
    const id = fixture.writes[0].split('/')[1];
    const selected = {
      ...settings,
      judgeModel: 'langchain/raven-1',
      rubricModel: 'openai/gpt-oss-120b',
    };
    const first = await claimEvaluation(id, selected);
    if (!first) throw new Error('Expected evaluation claim');

    const nextDay = Date.parse('2026-12-24T00:00:00Z');
    expect(await updateClaimedEvaluation(id, first.executionId, {
      status: 'deferred',
      attempts: first.evaluation.attempts - 1,
      retryAfter: nextDay,
      leaseUntil: 0,
    })).toBe(true);
    expect(await claimEvaluation(id, settings)).toBeNull();

    vi.setSystemTime(nextDay);
    const resumed = await claimEvaluation(id, settings);
    if (!resumed) throw new Error('Expected deferred evaluation claim');
    expect(resumed.evaluation).toMatchObject({
      model: settings.judgeModel,
      rubricModel: settings.rubricModel,
      attempts: first.evaluation.attempts,
    });
    expect(fixture.docs.get(`artifactEvaluations/${id}`)).toMatchObject({
      model: settings.judgeModel,
      rubricModel: settings.rubricModel,
      retryAfter: 0,
    });

    await updateClaimedEvaluation(id, resumed.executionId, {
      status: 'queued',
      leaseUntil: 0,
    });
    expect((await claimEvaluation(id, selected))?.evaluation).toMatchObject({
      model: settings.judgeModel,
      rubricModel: settings.rubricModel,
    });
  });

  it('deduplicates direct external API requests against the record-based backfill identity', async () => {
    const direct = {
      userId: 'user',
      recordId: 'quiz',
      generationStatus: 'completed' as const,
      generationAt: generation.generationAt,
    };
    await requestTerminalEvaluation(direct);
    await requestTerminalEvaluation(direct);
    const id = createHash('sha256')
      .update(artifactEvaluationIdentity('user', 'quiz'))
      .digest('hex');
    expect(artifactEvaluationIdentity('user', 'quiz')).toContain(
      '/record:quiz/',
    );
    expect(fixture.writes).toEqual([`artifactEvaluations/${id}`]);
    expect(fixture.docs.get(`artifactEvaluations/${id}`)).not.toHaveProperty(
      'jobId',
    );
  });

  it('claims only one execution and never rewrites generation data when evaluation fails', async () => {
    await requestTerminalEvaluation(generation);
    const id = fixture.writes[0].split('/')[1];
    const claim = await claimEvaluation(id, settings);
    expect(claim).not.toBeNull();
    expect(await claimEvaluation(id, settings)).toBeNull();
    if (!claim) throw new Error('Expected evaluation claim');
    expect(
      await updateClaimedEvaluation(id, 'other-execution', {
        status: 'failed',
      }),
    ).toBe(false);
    expect(
      await updateClaimedEvaluation(id, claim.executionId, {
        status: 'failed',
        lastError: 'Judge failed',
      }),
    ).toBe(true);
    expect(
      fixture.writes.every((path) => path.startsWith('artifactEvaluations/')),
    ).toBe(true);
  });

  it('uses only the independent evaluation request budget and rejects over-budget work atomically', async () => {
    await reserveEvaluationRequests(2);
    await expect(reserveEvaluationRequests(2)).rejects.toBeInstanceOf(
      EvaluationBudgetExceeded,
    );
    await reserveEvaluationRequests(1);
    expect(fixture.writes).toHaveLength(2);
    expect(
      fixture.writes.every((path) =>
        path.startsWith('artifactEvaluationUsage/'),
      ),
    ).toBe(true);
  });
});

const result: IArtifactEvaluationResult = {
  verdict: 'pass',
  traceStatus: 'available',
  traceId: 'trace',
  traceProjectId: 'project',
  sourceStatus: 'original',
  questionCount: 1,
  optionCount: 4,
  gateFailures: [],
  sanitizerChanged: false,
  gatesChecked: true,
  questions: [],
  quality: {},
  trajectory: {},
  inputTokens: 10,
  issues: [],
};

async function finishedEvaluation() {
  await requestTerminalEvaluation(generation);
  const id = fixture.writes[0].split('/')[1];
  const claim = await claimEvaluation(id, settings);
  if (!claim) throw new Error('Expected evaluation claim');
  await updateClaimedEvaluation(id, claim.executionId, {
    status: 'completed',
    result,
    feedbackStatus: 'pending',
  });
  return id;
}

describe('durable feedback retries', () => {
  it('reconciles a pending result after a publisher crash, without claiming the judge again', async () => {
    vi.useFakeTimers();
    const id = await finishedEvaluation();
    const first = await claimEvaluationFeedback(id);
    expect(first?.result).toEqual(result);
    expect(await claimEvaluationFeedback(id)).toBeNull();
    await reconcileArtifactEvaluations();
    expect(fixture.enqueue).not.toHaveBeenCalled();
    vi.advanceTimersByTime(13 * 60_000);
    await reconcileArtifactEvaluations();
    expect(fixture.enqueue).toHaveBeenCalledWith(
      { evaluationId: id },
      expect.any(Object),
    );
    const second = await claimEvaluationFeedback(id);
    expect(second?.result).toEqual(result);
    expect(await claimEvaluation(id, settings)).toBeNull();
    if (!first || !second) throw new Error('Expected both feedback leases');
    expect(
      await finishEvaluationFeedback(id, first.executionId, 'published'),
    ).toBe(false);
    expect(
      await finishEvaluationFeedback(id, second.executionId, 'published'),
    ).toBe(true);
    const stored = fixture.docs.get(`artifactEvaluations/${id}`);
    expect(stored).toMatchObject({
      result,
      status: 'completed',
      attempts: 1,
      feedbackAttempts: 2,
      feedbackStatus: 'published',
    });
  });

  it('requeues failed publication after backoff using the completed evaluation ID', async () => {
    vi.useFakeTimers();
    const id = await finishedEvaluation();
    const claim = await claimEvaluationFeedback(id);
    if (!claim) throw new Error('Expected feedback claim');
    await finishEvaluationFeedback(id, claim.executionId, 'failed');
    await reconcileArtifactEvaluations();
    expect(fixture.enqueue).not.toHaveBeenCalled();
    vi.advanceTimersByTime(16 * 60_000);
    await reconcileArtifactEvaluations();
    expect(fixture.enqueue).toHaveBeenCalledWith(
      { evaluationId: id },
      expect.any(Object),
    );
    expect(await claimEvaluation(id, settings)).toBeNull();
  });

  it('backs off failed feedback and stops after the independent attempt cap', async () => {
    vi.useFakeTimers();
    const id = await finishedEvaluation();
    for (let i = 0; i < MAX_FEEDBACK_ATTEMPTS; i++) {
      const claim = await claimEvaluationFeedback(id);
      if (!claim) throw new Error('Expected a feedback claim');
      await finishEvaluationFeedback(id, claim.executionId, 'failed');
      expect(await claimEvaluationFeedback(id)).toBeNull();
      vi.advanceTimersByTime(61 * 60_000);
    }
    expect(await claimEvaluationFeedback(id)).toBeNull();
    await reconcileArtifactEvaluations();
    expect(fixture.enqueue).not.toHaveBeenCalled();
    expect(fixture.docs.get(`artifactEvaluations/${id}`)).toMatchObject({
      status: 'completed',
      result,
      attempts: 1,
      feedbackAttempts: MAX_FEEDBACK_ATTEMPTS,
      feedbackStatus: 'exhausted',
    });
  });
});
