/** Stores experiments, and makes sure that only one worker at a time works on each. */
import { randomUUID } from 'node:crypto';
import { getFirestore } from 'firebase-admin/firestore';
import { getFunctions } from 'firebase-admin/functions';
import {
  ARTIFACT_EXPERIMENT_REVIEWS,
  ARTIFACT_EXPERIMENTS_COLLECTION,
  artifactExperimentReviewSchema,
  artifactExperimentSchema,
  experimentReviewId,
  type IArtifactExperiment,
  type IArtifactExperimentReview,
} from '@shared-types/artifact-experiments';
import {
  ARTIFACT_GOLDEN_CASES_COLLECTION,
  artifactGoldenCaseSchema,
} from '@shared-types/artifact-golden-cases';

const QUEUE = 'locations/asia-east1/functions/processArtifactExperiment';
/** The time limit of the worker, and the most that Cloud Tasks waits for it. */
export const EXPERIMENT_TIMEOUT_SECONDS = 1800;
/** Renewed with every saved review, which can take 15.5 minutes with all its retries. */
const LEASE_MS = 17 * 60_000;
export const MAX_EXPERIMENT_ATTEMPTS = 4;
/** One per hour, so that LangSmith can be down for a day. */
const MAX_COPY_ATTEMPTS = 24;

function experimentRef(id: string) {
  return getFirestore().collection(ARTIFACT_EXPERIMENTS_COLLECTION).doc(id);
}

export async function readExperimentReviews(
  id: string,
): Promise<IArtifactExperimentReview[]> {
  const { docs } = await experimentRef(id)
    .collection(ARTIFACT_EXPERIMENT_REVIEWS)
    .get();
  return docs.map((doc) => artifactExperimentReviewSchema.parse(doc.data()));
}

export async function enqueueArtifactExperiment(
  id: string,
  suffix = 'initial',
): Promise<void> {
  try {
    await getFunctions()
      .taskQueue<{ experimentId: string }>(QUEUE)
      .enqueue(
        { experimentId: id },
        {
          id: `${id}-${suffix}`,
          dispatchDeadlineSeconds: EXPERIMENT_TIMEOUT_SECONDS,
        },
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

export interface IClaimedExperiment {
  id: string;
  executionId: string;
  experiment: IArtifactExperiment;
}

const labeledCaseSchema = artifactGoldenCaseSchema.pick({
  checks: true,
  removedAt: true,
});

/** Takes on an experiment that is waiting or was abandoned. The first claim fixes its questions. */
export async function claimExperiment(
  id: string,
): Promise<IClaimedExperiment | null> {
  const db = getFirestore();
  const ref = experimentRef(id);
  return db.runTransaction(async (transaction) => {
    const experiment = artifactExperimentSchema.safeParse(
      (await transaction.get(ref)).data(),
    ).data;
    const now = Date.now();
    const isOpen =
      experiment?.status === 'queued' ||
      (experiment?.status === 'running' && (experiment.leaseUntil ?? 0) <= now);
    if (!experiment || !isOpen) return null;
    const updatedAt = new Date(now).toISOString();
    const fail = (error: string) => {
      transaction.update(ref, { status: 'failed', error, updatedAt });
      return null;
    };
    if (experiment.attempts >= MAX_EXPERIMENT_ATTEMPTS)
      return fail('The worker stopped unexpectedly too many times.');
    let { caseIds } = experiment;
    if (!caseIds.length) {
      const { docs } = await transaction.get(
        db
          .collection(ARTIFACT_GOLDEN_CASES_COLLECTION)
          .where('split', '==', experiment.split)
          .select('checks', 'removedAt'),
      );
      caseIds = docs.flatMap((doc) => {
        const labeled = labeledCaseSchema.safeParse(doc.data()).data;
        return labeled &&
          !labeled.removedAt &&
          Object.keys(labeled.checks).length
          ? [doc.id]
          : [];
      });
      if (!caseIds.length)
        return fail(`The ${experiment.split} split has no labeled questions.`);
    }
    const patch = {
      status: 'running' as const,
      caseIds,
      attempts: experiment.attempts + 1,
      executionId: randomUUID(),
      leaseUntil: now + LEASE_MS,
      updatedAt,
    };
    transaction.update(ref, patch);
    return {
      id,
      executionId: patch.executionId,
      experiment: { ...experiment, ...patch },
    };
  });
}

/**
 * Also renews the lease, and stores a new review together with the totals. Returns false if another
 * worker has taken over.
 */
export async function updateClaimedExperiment(
  { id, executionId }: IClaimedExperiment,
  patch: Partial<IArtifactExperiment>,
  review?: IArtifactExperimentReview,
): Promise<boolean> {
  const ref = experimentRef(id);
  return getFirestore().runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (
      snapshot.get('executionId') !== executionId ||
      snapshot.get('status') !== 'running'
    )
      return false;
    const now = Date.now();
    transaction.update(ref, {
      leaseUntil: now + LEASE_MS,
      ...patch,
      updatedAt: new Date(now).toISOString(),
    });
    if (review)
      transaction.set(
        ref
          .collection(ARTIFACT_EXPERIMENT_REVIEWS)
          .doc(experimentReviewId(review)),
        review,
      );
    return true;
  });
}

/** Takes on an ended experiment that LangSmith has no copy of yet. */
export async function claimExperimentCopy(
  id: string,
): Promise<IClaimedExperiment | null> {
  const ref = experimentRef(id);
  return getFirestore().runTransaction(async (transaction) => {
    const experiment = artifactExperimentSchema.safeParse(
      (await transaction.get(ref)).data(),
    ).data;
    const now = Date.now();
    if (
      experiment?.copy?.status !== 'pending' ||
      (experiment.copy.leaseUntil ?? 0) > now
    )
      return null;
    const { attempts } = experiment.copy;
    if (attempts >= MAX_COPY_ATTEMPTS) {
      transaction.update(ref, { copy: { status: 'failed', attempts } });
      return null;
    }
    const executionId = randomUUID();
    transaction.update(ref, {
      copy: {
        status: 'pending',
        attempts: attempts + 1,
        executionId,
        leaseUntil: now + LEASE_MS,
      },
    });
    return { id, executionId, experiment };
  });
}

/** Without a URL, the copy is left for the next attempt. */
export async function finishExperimentCopy(
  { id, executionId }: IClaimedExperiment,
  url?: string,
): Promise<void> {
  const ref = experimentRef(id);
  await getFirestore().runTransaction(async (transaction) => {
    const copy = artifactExperimentSchema.safeParse(
      (await transaction.get(ref)).data(),
    ).data?.copy;
    if (copy?.executionId !== executionId) return;
    transaction.update(ref, {
      copy: {
        status: url ? 'copied' : 'pending',
        attempts: copy.attempts,
        ...(url ? { url } : {}),
      },
    });
  });
}

/** Picks up experiments that were never enqueued, were abandoned, or have no copy yet. */
export async function reconcileArtifactExperiments(): Promise<void> {
  const collection = getFirestore().collection(ARTIFACT_EXPERIMENTS_COLLECTION);
  const now = Date.now();
  const snapshots = await Promise.all([
    collection.where('status', '==', 'queued').limit(20).get(),
    collection.where('status', '==', 'running').limit(20).get(),
    collection.where('copy.status', '==', 'pending').limit(20).get(),
  ]);
  for (const doc of snapshots.flatMap(({ docs }) => docs)) {
    const experiment = artifactExperimentSchema.safeParse(doc.data()).data;
    if (!experiment) continue;
    const { status, leaseUntil = 0, copy } = experiment;
    if (status === 'running' && leaseUntil > now) continue;
    if ((copy?.leaseUntil ?? 0) > now) continue;
    await enqueueArtifactExperiment(
      doc.id,
      `reconcile-${Math.floor(now / 3_600_000)}`,
    );
  }
}
