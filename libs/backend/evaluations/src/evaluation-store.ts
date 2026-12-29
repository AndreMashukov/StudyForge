import { createHash, randomUUID } from 'node:crypto';
import { getFirestore } from 'firebase-admin/firestore';
import { getFunctions } from 'firebase-admin/functions';
import {
  ARTIFACT_EVALUATIONS_COLLECTION,
  ARTIFACT_EVALUATION_RUBRIC,
  ARTIFACT_EVALUATION_SETTINGS_DOCUMENT,
  artifactEvaluationSchema,
  artifactEvaluationIdentity,
  parseArtifactEvaluationSettings,
  type IArtifactEvaluation,
  type IArtifactEvaluationSettings,
  type IArtifactEvaluationResult,
} from '@shared-types/artifact-evaluations';

const QUEUE = 'locations/asia-east1/functions/processArtifactEvaluation';
const LEASE_MS = 12 * 60 * 1000;
export const MAX_EVALUATION_ATTEMPTS = 4;
export const MAX_FEEDBACK_ATTEMPTS = 4;

export function evaluationRef(id: string) {
  return getFirestore().collection(ARTIFACT_EVALUATIONS_COLLECTION).doc(id);
}

export async function readEvaluationSettings(): Promise<IArtifactEvaluationSettings> {
  const doc = await getFirestore()
    .collection('adminSettings')
    .doc(ARTIFACT_EVALUATION_SETTINGS_DOCUMENT)
    .get();
  return parseArtifactEvaluationSettings(doc.data());
}

export interface IEvaluationGeneration {
  userId: string;
  recordId: string;
  jobId?: string;
  generationStatus: 'completed' | 'failed';
  generationAt: string;
}

export function terminalDiagramQuizGeneration(
  userId: string,
  jobId: string,
  previous: unknown,
  next: unknown,
  eventTime: string,
): IEvaluationGeneration | null {
  if (typeof next !== 'object' || next === null) return null;
  const job = next;
  if (
    !('kind' in job) ||
    job.kind !== 'artifactAgent' ||
    !('artifactKind' in job) ||
    job.artifactKind !== 'diagramQuiz'
  )
    return null;
  if (
    !('status' in job) ||
    (job.status !== 'completed' && job.status !== 'failed')
  )
    return null;
  if (
    typeof previous === 'object' &&
    previous !== null &&
    'status' in previous &&
    (previous.status === 'completed' || previous.status === 'failed')
  )
    return null;
  if (!('recordId' in job) || typeof job.recordId !== 'string' || !job.recordId)
    return null;
  return {
    userId,
    recordId: job.recordId,
    jobId,
    generationStatus: job.status,
    generationAt: eventTime,
  };
}

/** Direct API generations write their terminal state on the artifact itself. */
export function terminalExternalDiagramQuizGeneration(
  userId: string,
  recordId: string,
  previous: unknown,
  next: unknown,
  eventTime: string,
): IEvaluationGeneration | null {
  if (
    typeof next !== 'object' ||
    next === null ||
    !('generationOrigin' in next) ||
    next.generationOrigin !== 'externalApi'
  )
    return null;
  if (
    !('generationStatus' in next) ||
    (next.generationStatus !== 'completed' &&
      next.generationStatus !== 'failed')
  )
    return null;
  if (
    typeof previous === 'object' &&
    previous !== null &&
    'generationStatus' in previous &&
    (previous.generationStatus === 'completed' ||
      previous.generationStatus === 'failed')
  )
    return null;
  return {
    userId,
    recordId,
    generationStatus: next.generationStatus,
    generationAt: eventTime,
  };
}

export async function requestTerminalEvaluation(
  generation: IEvaluationGeneration,
): Promise<void> {
  const settings = await readEvaluationSettings();
  if (!settings.enabled) return;
  const id = createHash('sha256')
    .update(
      artifactEvaluationIdentity(
        generation.userId,
        generation.recordId,
        generation.jobId,
      ),
    )
    .digest('hex');
  const now = new Date().toISOString();
  const evaluation: IArtifactEvaluation = {
    ...generation,
    artifactKind: 'diagramQuiz',
    rubricVersion: ARTIFACT_EVALUATION_RUBRIC,
    status: 'queued',
    attempts: 0,
    createdAt: now,
    updatedAt: now,
  };
  const ref = evaluationRef(id);
  await getFirestore().runTransaction(async (transaction) => {
    if (!(await transaction.get(ref)).exists)
      transaction.create(ref, evaluation);
  });
}

export async function enqueueArtifactEvaluation(
  id: string,
  suffix = 'initial',
): Promise<void> {
  try {
    await getFunctions()
      .taskQueue<{ evaluationId: string }>(QUEUE)
      .enqueue(
        { evaluationId: id },
        { id: `${id}-${suffix}`, dispatchDeadlineSeconds: 540 },
      );
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'functions/task-already-exists'
    )
      return;
    throw error;
  }
}

export interface IClaimedEvaluation {
  evaluation: IArtifactEvaluation;
  executionId: string;
}

export async function claimEvaluation(
  id: string,
  settings: IArtifactEvaluationSettings,
): Promise<IClaimedEvaluation | null> {
  const ref = evaluationRef(id);
  return getFirestore().runTransaction(async (transaction) => {
    const parsed = artifactEvaluationSchema.safeParse(
      (await transaction.get(ref)).data(),
    );
    if (!parsed.success) return null;
    const evaluation = parsed.data;
    const now = Date.now();
    if (evaluation.status === 'running' && (evaluation.leaseUntil ?? 0) > now)
      return null;
    if (!['queued', 'running', 'deferred'].includes(evaluation.status))
      return null;
    if ((evaluation.retryAfter ?? 0) > now) return null;
    if (!settings.enabled) {
      transaction.update(ref, {
        status: 'skipped',
        lastError: 'Evaluations disabled',
        updatedAt: new Date(now).toISOString(),
      });
      return null;
    }
    if (evaluation.attempts >= MAX_EVALUATION_ATTEMPTS) {
      transaction.update(ref, {
        status: 'failed',
        lastError: 'Evaluation attempts exhausted',
        updatedAt: new Date(now).toISOString(),
      });
      return null;
    }
    const executionId = randomUUID();
    const wasDeferred = evaluation.status === 'deferred';
    const model = wasDeferred
      ? settings.judgeModel
      : evaluation.model ?? settings.judgeModel;
    const rubricModel = wasDeferred
      ? settings.rubricModel
      : evaluation.rubricModel ?? settings.rubricModel;
    const claimed: IArtifactEvaluation = {
      ...evaluation,
      status: 'running',
      model,
      rubricModel,
      executionId,
      leaseUntil: now + LEASE_MS,
      attempts: evaluation.attempts + 1,
      updatedAt: new Date(now).toISOString(),
    };
    transaction.update(ref, {
      status: claimed.status,
      model,
      rubricModel,
      executionId,
      leaseUntil: claimed.leaseUntil,
      attempts: claimed.attempts,
      updatedAt: claimed.updatedAt,
      retryAfter: 0,
    });
    return { evaluation: claimed, executionId };
  });
}

export async function updateClaimedEvaluation(
  id: string,
  executionId: string,
  patch: Partial<IArtifactEvaluation>,
): Promise<boolean> {
  const ref = evaluationRef(id);
  return getFirestore().runTransaction(async (transaction) => {
    const row = artifactEvaluationSchema.safeParse(
      (await transaction.get(ref)).data(),
    );
    if (
      !row.success ||
      row.data.executionId !== executionId ||
      row.data.status !== 'running'
    )
      return false;
    transaction.update(ref, { ...patch, updatedAt: new Date().toISOString() });
    return true;
  });
}

export interface IClaimedEvaluationFeedback {
  evaluation: IArtifactEvaluation;
  result: IArtifactEvaluationResult;
  executionId: string;
}

function feedbackReady(evaluation: IArtifactEvaluation, now: number): boolean {
  return (
    (evaluation.status === 'completed' || evaluation.status === 'partial') &&
    Boolean(evaluation.result) &&
    (evaluation.feedbackStatus === 'pending' ||
      evaluation.feedbackStatus === 'failed') &&
    (evaluation.feedbackLeaseUntil ?? 0) <= now &&
    (evaluation.feedbackRetryAfter ?? 0) <= now
  );
}

/** Feedback has its own retry counter and lease, independent of judge execution. */
export async function claimEvaluationFeedback(
  id: string,
): Promise<IClaimedEvaluationFeedback | null> {
  const ref = evaluationRef(id);
  return getFirestore().runTransaction(async (transaction) => {
    const parsed = artifactEvaluationSchema.safeParse(
      (await transaction.get(ref)).data(),
    );
    const now = Date.now();
    if (
      !parsed.success ||
      !feedbackReady(parsed.data, now) ||
      !parsed.data.result
    )
      return null;
    const evaluation = parsed.data;
    const attempts = evaluation.feedbackAttempts ?? 0;
    if (attempts >= MAX_FEEDBACK_ATTEMPTS) {
      transaction.update(ref, {
        feedbackStatus: 'exhausted',
        feedbackLeaseUntil: 0,
        feedbackRetryAfter: 0,
      });
      return null;
    }
    const executionId = randomUUID();
    transaction.update(ref, {
      feedbackStatus: 'pending',
      feedbackAttempts: attempts + 1,
      feedbackExecutionId: executionId,
      feedbackLeaseUntil: now + LEASE_MS,
      feedbackRetryAfter: 0,
    });
    return { evaluation, result: parsed.data.result, executionId };
  });
}

export async function finishEvaluationFeedback(
  id: string,
  executionId: string,
  status: 'published' | 'failed' | 'not_applicable',
): Promise<boolean> {
  const ref = evaluationRef(id);
  return getFirestore().runTransaction(async (transaction) => {
    const parsed = artifactEvaluationSchema.safeParse(
      (await transaction.get(ref)).data(),
    );
    if (
      !parsed.success ||
      parsed.data.feedbackStatus !== 'pending' ||
      parsed.data.feedbackExecutionId !== executionId
    )
      return false;
    const attempts = parsed.data.feedbackAttempts ?? 0;
    const exhausted = status === 'failed' && attempts >= MAX_FEEDBACK_ATTEMPTS;
    const retryAfter =
      status === 'failed' && !exhausted
        ? Date.now() +
          Math.min(60, 15 * 2 ** Math.max(0, attempts - 1)) * 60_000
        : 0;
    transaction.update(ref, {
      feedbackStatus: exhausted ? 'exhausted' : status,
      feedbackLeaseUntil: 0,
      feedbackRetryAfter: retryAfter,
    });
    return true;
  });
}

export class EvaluationBudgetExceeded extends Error {
  constructor(readonly retryAfter: number) {
    super('Daily evaluation request limit reached');
  }
}

/**
 * Reserve the planned requests before calling a provider, so a budget deferral cannot repeat a partial evaluation.
 * A second look at open checks is reserved on its own. Without budget for it, the first answers stand.
 */
export async function reserveEvaluationRequests(
  required: number,
): Promise<void> {
  if (required === 0) return;
  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  const tomorrow = Date.parse(`${day}T00:00:00Z`) + 86400000;
  const db = getFirestore();
  const ref = db.collection('artifactEvaluationUsage').doc(day);
  const settingsRef = db
    .collection('adminSettings')
    .doc(ARTIFACT_EVALUATION_SETTINGS_DOCUMENT);
  await db.runTransaction(async (transaction) => {
    const [settingsSnapshot, usage] = await Promise.all([
      transaction.get(settingsRef),
      transaction.get(ref),
    ]);
    const settings = parseArtifactEvaluationSettings(settingsSnapshot.data());
    const count = usage.get('requests');
    const requests = typeof count === 'number' ? count : 0;
    if (!settings.enabled) throw new Error('Evaluations disabled');
    if (required > settings.maxDailyRequests)
      throw new Error('Evaluation requires more requests than the daily limit');
    if (requests + required > settings.maxDailyRequests)
      throw new EvaluationBudgetExceeded(tomorrow);
    transaction.set(ref, {
      requests: requests + required,
      day,
      updatedAt: now.toISOString(),
    });
  });
}

/** Reconcile queued requests, expired worker leases, and requests deferred by the budget. */
export async function reconcileArtifactEvaluations(): Promise<void> {
  if (!(await readEvaluationSettings()).enabled) return;
  const collection = getFirestore().collection(ARTIFACT_EVALUATIONS_COLLECTION);
  const now = Date.now();
  const snapshots = await Promise.all([
    collection.where('status', '==', 'queued').limit(100).get(),
    collection.where('status', '==', 'running').limit(100).get(),
    collection.where('status', '==', 'deferred').limit(100).get(),
    collection
      .where('feedbackStatus', 'in', ['pending', 'failed'])
      .limit(100)
      .get(),
  ]);
  for (const doc of snapshots.flatMap((snapshot) => snapshot.docs)) {
    const row = artifactEvaluationSchema.safeParse(doc.data());
    if (!row.success) continue;
    const evaluationReady =
      ['queued', 'running', 'deferred'].includes(row.data.status) &&
      (row.data.retryAfter ?? 0) <= now &&
      (row.data.status !== 'running' || (row.data.leaseUntil ?? 0) <= now);
    if (!evaluationReady && !feedbackReady(row.data, now)) continue;
    await enqueueArtifactEvaluation(
      doc.id,
      `reconcile-${Math.floor(now / 3600000)}`,
    );
  }
}
