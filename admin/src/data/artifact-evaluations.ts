import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  ARTIFACT_EVALUATIONS_COLLECTION,
  ARTIFACT_EVALUATION_RUBRIC,
  ARTIFACT_EVALUATION_SETTINGS_DOCUMENT,
  artifactEvaluationSchema,
  artifactEvaluationIdentity,
  artifactEvaluationSettingsSchema,
  artifactEvaluationQuizSchema,
  parseArtifactEvaluationSettings,
  serializeArtifactEvaluationQuiz,
  type IArtifactEvaluation,
  type IArtifactEvaluationSettings,
  type IArtifactEvaluationQuiz,
} from '@shared-types';
import { requireAdminSession } from '../auth/session';
import { getAdminFirestore } from '../firebase/admin';
import { toIsoString } from './firestore-iso';

export interface IAdminArtifactEvaluation extends IArtifactEvaluation {
  id: string;
}

function evaluationCollection() {
  return getAdminFirestore().collection(ARTIFACT_EVALUATIONS_COLLECTION);
}
function settingsRef() {
  return getAdminFirestore()
    .collection('adminSettings')
    .doc(ARTIFACT_EVALUATION_SETTINGS_DOCUMENT);
}

export async function readArtifactEvaluationSettings(): Promise<IArtifactEvaluationSettings> {
  await requireAdminSession();
  return parseArtifactEvaluationSettings((await settingsRef().get()).data());
}

export async function saveArtifactEvaluationSettings(
  input: unknown,
): Promise<void> {
  const session = await requireAdminSession();
  const settings = artifactEvaluationSettingsSchema.parse(input);
  await settingsRef().set({
    ...settings,
    updatedBy: session.uid,
    updatedAt: new Date().toISOString(),
  });
}

export async function listArtifactEvaluations(): Promise<
  IAdminArtifactEvaluation[]
> {
  await requireAdminSession();
  const docs = await evaluationCollection()
    .orderBy('generationAt', 'desc')
    .limit(500)
    .get();
  return docs.docs.flatMap((doc) => {
    const parsed = artifactEvaluationSchema.safeParse(doc.data());
    return parsed.success ? [{ ...parsed.data, id: doc.id }] : [];
  });
}

export async function readArtifactEvaluation(id: string): Promise<{
  evaluation: IAdminArtifactEvaluation;
  quiz: IArtifactEvaluationQuiz | null;
  quizChanged: boolean;
  quizMissing: boolean;
} | null> {
  await requireAdminSession();
  const parsed = artifactEvaluationSchema.safeParse(
    (await evaluationCollection().doc(id).get()).data(),
  );
  if (!parsed.success) return null;
  const record = parsed.data;
  const snapshot = await getAdminFirestore()
    .collection('users')
    .doc(record.userId)
    .collection('diagramQuizzes')
    .doc(record.recordId)
    .get();
  const quiz = artifactEvaluationQuizSchema.safeParse(snapshot.data());
  const hash = quiz.success
    ? createHash('sha256')
        .update(serializeArtifactEvaluationQuiz(quiz.data))
        .digest('hex')
    : undefined;
  return {
    evaluation: { ...record, id },
    quiz: quiz.success ? quiz.data : null,
    quizChanged: Boolean(
      quiz.success &&
        record.result?.quizHash &&
        record.result.quizHash !== hash,
    ),
    quizMissing: !snapshot.exists,
  };
}

export async function queueArtifactReevaluation(id: string): Promise<string> {
  await requireAdminSession();
  if (!(await readArtifactEvaluationSettings()).enabled)
    throw new Error('Enable evaluations first');
  const parsed = artifactEvaluationSchema.parse(
    (await evaluationCollection().doc(id).get()).data(),
  );
  if (['queued', 'running', 'deferred'].includes(parsed.status))
    throw new Error('Evaluation already pending');
  const now = new Date().toISOString();
  const ref = evaluationCollection().doc(randomUUID());
  const next: IArtifactEvaluation = {
    artifactKind: 'diagramQuiz',
    userId: parsed.userId,
    recordId: parsed.recordId,
    ...(parsed.jobId ? { jobId: parsed.jobId } : {}),
    generationStatus: parsed.generationStatus,
    generationAt: parsed.generationAt,
    status: 'queued',
    rubricVersion: ARTIFACT_EVALUATION_RUBRIC,
    createdAt: now,
    updatedAt: now,
    attempts: 0,
    previousEvaluationId: id,
  };
  const db = getAdminFirestore();
  const quizRef = db
    .collection('users')
    .doc(parsed.userId)
    .collection('diagramQuizzes')
    .doc(parsed.recordId);
  await db.runTransaction(async (transaction) => {
    if (!(await transaction.get(quizRef)).exists)
      throw new Error('The diagram quiz has been deleted');
    transaction.create(ref, next);
  });
  return ref.id;
}

/** Queue old artifacts in a single Firestore bulk write. Existing evaluations are retained. */
export async function queueUnevaluatedDiagramQuizzes(): Promise<number> {
  await requireAdminSession();
  if (!(await readArtifactEvaluationSettings()).enabled)
    throw new Error('Enable evaluations first');
  const db = getAdminFirestore();
  const [artifacts, evaluations] = await Promise.all([
    db
      .collectionGroup('diagramQuizzes')
      .select(
        'generationStatus',
        'createdAt',
        'completedAt',
        'generationDiagnostics',
      )
      .get(),
    evaluationCollection()
      .where('rubricVersion', '==', ARTIFACT_EVALUATION_RUBRIC)
      .select('userId', 'recordId')
      .get(),
  ]);
  const existing = new Set(
    evaluations.docs.map(
      (doc) => `${doc.get('userId')}/${doc.get('recordId')}`,
    ),
  );
  const writer = db.bulkWriter();
  let count = 0;
  const writes: Promise<void>[] = [];
  for (const doc of artifacts.docs) {
    const userId = doc.ref.parent.parent?.id;
    if (!userId || existing.has(`${userId}/${doc.id}`)) continue;
    const status = doc.get('generationStatus');
    if (
      status === 'pending' ||
      (status !== undefined && status !== 'completed' && status !== 'failed')
    )
      continue;
    const jobId = doc.get('generationDiagnostics.adkSessionId');
    const now = new Date().toISOString();
    const generationAt =
      toIsoString(doc.get('completedAt')) ??
      toIsoString(doc.get('createdAt')) ??
      now;
    const evaluation: IArtifactEvaluation = {
      artifactKind: 'diagramQuiz',
      userId,
      recordId: doc.id,
      generationStatus: status === 'failed' ? 'failed' : 'completed',
      ...(typeof jobId === 'string' && jobId ? { jobId } : {}),
      generationAt,
      rubricVersion: ARTIFACT_EVALUATION_RUBRIC,
      createdAt: now,
      updatedAt: now,
      status: 'queued',
      attempts: 0,
    };
    const id = createHash('sha256')
      .update(artifactEvaluationIdentity(userId, doc.id, evaluation.jobId))
      .digest('hex');
    writes.push(
      writer
        .create(evaluationCollection().doc(id), evaluation)
        .then(() => {
          count++;
        })
        .catch((error: unknown) => {
          if (
            !(
              typeof error === 'object' &&
              error !== null &&
              'code' in error &&
              (error.code === 6 || error.code === 'already-exists')
            )
          )
            throw error;
        }),
    );
  }
  await writer.close();
  await Promise.all(writes);
  return count;
}

export async function reviewArtifactEvaluation(
  id: string,
  input: unknown,
): Promise<void> {
  const actor = await requireAdminSession();
  const review = z
    .object({
      verdict: z.enum(['confirmed', 'dismissed', 'needs_review']),
      note: z.string().max(2000),
    })
    .parse(input);
  const ref = evaluationCollection().doc(id);
  await getAdminFirestore().runTransaction(async (transaction) => {
    const parsed = artifactEvaluationSchema.parse(
      (await transaction.get(ref)).data(),
    );
    if (!parsed.result) throw new Error('Evaluation has no results to review');
    transaction.update(ref, {
      review: {
        ...review,
        reviewedBy: actor.uid,
        reviewedAt: new Date().toISOString(),
      },
    });
  });
}

export async function readEvaluationTitles(
  rows: IAdminArtifactEvaluation[],
): Promise<Record<string, string>> {
  await requireAdminSession();
  if (!rows.length) return {};
  const db = getAdminFirestore();
  const refs = new Map(
    rows.map((row) => [
      `${row.userId}/${row.recordId}`,
      db
        .collection('users')
        .doc(row.userId)
        .collection('diagramQuizzes')
        .doc(row.recordId),
    ]),
  );
  const docs = await db.getAll(...refs.values(), { fieldMask: ['title'] });
  const titles: Record<string, string> = {};
  for (const doc of docs) {
    const title = doc.get('title');
    if (typeof title === 'string')
      titles[`${doc.ref.parent.parent?.id}/${doc.id}`] = title;
  }
  return titles;
}

export async function listArtifactEvaluationHistory(
  userId: string,
  recordId: string,
): Promise<IAdminArtifactEvaluation[]> {
  await requireAdminSession();
  const snapshot = await evaluationCollection()
    .where('recordId', '==', recordId)
    .get();
  return snapshot.docs
    .flatMap((doc) => {
      const parsed = artifactEvaluationSchema.safeParse(doc.data());
      return parsed.success && parsed.data.userId === userId
        ? [{ ...parsed.data, id: doc.id }]
        : [];
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function reviewArtifactEvaluationQuestion(
  id: string,
  questionIndex: number,
  input: unknown,
): Promise<void> {
  const actor = await requireAdminSession();
  const index = z.number().int().nonnegative().parse(questionIndex);
  const review = z
    .object({
      verdict: z.enum([
        'key_correct',
        'key_incorrect',
        'ambiguous',
        'insufficient',
      ]),
      note: z.string().max(2000),
    })
    .parse(input);
  const ref = evaluationCollection().doc(id);
  await getAdminFirestore().runTransaction(async (transaction) => {
    const evaluation = artifactEvaluationSchema.parse(
      (await transaction.get(ref)).data(),
    );
    if (!evaluation.result || index >= evaluation.result.questionCount)
      throw new Error('Question evaluation unavailable');
    transaction.update(ref, {
      [`questionReviews.${index}`]: {
        ...review,
        reviewedBy: actor.uid,
        reviewedAt: new Date().toISOString(),
      },
    });
  });
}

/** Coverage includes every eligible stored quiz, even when no evaluation has been requested. */
export async function readArtifactEvaluationCoverage(filters: {
  from?: string;
  to?: string;
  model?: string;
}): Promise<{
  eligible: number;
  requested: number;
  evaluated: number;
  models: string[];
}> {
  await requireAdminSession();
  const db = getAdminFirestore();
  const [artifacts, evaluations] = await Promise.all([
    db
      .collectionGroup('diagramQuizzes')
      .select('generationStatus', 'createdAt', 'completedAt', 'generationModel')
      .get(),
    evaluationCollection()
      .where('rubricVersion', '==', ARTIFACT_EVALUATION_RUBRIC)
      .select('userId', 'recordId', 'result.verdict')
      .get(),
  ]);
  const requested = new Set<string>();
  const evaluated = new Set<string>();
  for (const row of evaluations.docs) {
    const identity = `${row.get('userId')}/${row.get('recordId')}`;
    requested.add(identity);
    if (row.get('result.verdict') !== undefined) evaluated.add(identity);
  }
  let eligible = 0;
  let requestedCount = 0;
  let evaluatedCount = 0;
  const models = new Set<string>();
  for (const quiz of artifacts.docs) {
    const status = quiz.get('generationStatus');
    const userId = quiz.ref.parent.parent?.id;
    if (
      !userId ||
      (status !== undefined && status !== 'completed' && status !== 'failed')
    )
      continue;
    const model = quiz.get('generationModel');
    if (typeof model === 'string' && model) models.add(model);
    const date = (
      toIsoString(quiz.get('completedAt')) ?? toIsoString(quiz.get('createdAt'))
    )?.slice(0, 10);
    if (filters.model && model !== filters.model) continue;
    if (
      (filters.from && (!date || date < filters.from)) ||
      (filters.to && (!date || date > filters.to))
    )
      continue;
    eligible++;
    const identity = `${userId}/${quiz.id}`;
    if (requested.has(identity)) requestedCount++;
    if (evaluated.has(identity)) evaluatedCount++;
  }
  return {
    eligible,
    requested: requestedCount,
    evaluated: evaluatedCount,
    models: [...models],
  };
}

/** Keep the last meaningful result visible while a new attempt is pending or the quiz disappeared. */
export function selectEvaluationResultsForMetrics(
  rows: IAdminArtifactEvaluation[],
): IAdminArtifactEvaluation[] {
  const selected = new Map<string, IAdminArtifactEvaluation>();
  const hasResult = (row: IAdminArtifactEvaluation) =>
    Boolean(
      row.result &&
        (row.generationStatus === 'failed' ||
          row.result.verdict !== 'unavailable'),
    );
  for (const row of [...rows].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt),
  )) {
    const key = `${row.userId}/${row.jobId ?? row.recordId}`;
    const previous = selected.get(key);
    if (!previous || hasResult(row) || !hasResult(previous))
      selected.set(key, row);
  }
  return [...selected.values()];
}
