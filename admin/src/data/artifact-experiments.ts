import 'server-only';
import { z } from 'zod';
import {
  ARTIFACT_EXPERIMENT_REVIEWS,
  ARTIFACT_EXPERIMENTS_COLLECTION,
  artifactExperimentRequestSchema,
  artifactExperimentReviewSchema,
  artifactExperimentSchema,
  type GoldenLabels,
  type IArtifactExperiment,
  type IArtifactExperimentRequest,
  type IReviewedExperiment,
} from '@shared-types/artifact-experiments';
import {
  ARTIFACT_GOLDEN_CASES_COLLECTION,
  ARTIFACT_GOLDEN_CHECKS,
  artifactGoldenCaseSchema,
  artifactGoldenContentSchema,
  type ArtifactGoldenCheck,
} from '@shared-types/artifact-golden-cases';
import { shippedRubricWording } from '@shared-types/diagram-quiz-rubric-wording';
import { requireAdminSession } from '../auth/session';
import { getAdminFirestore } from '../firebase/admin';
import { readArtifactEvaluationSettings } from './artifact-evaluations';
import { listGoldenCases } from './artifact-golden-cases';

const LIST_LIMIT = 100;

/** A problem to show to the admin. */
export class ExperimentError extends Error {}

export interface IAdminArtifactExperiment extends IArtifactExperiment {
  id: string;
}

/** With its answers, which are only read once it has ended. */
export interface IReviewedArtifactExperiment
  extends IAdminArtifactExperiment,
    IReviewedExperiment {}

/** Leaves out the lesson, which can be long. */
const experimentQuestionSchema = artifactGoldenCaseSchema
  .pick({
    evaluationId: true,
    quizTitle: true,
    questionIndex: true,
    checks: true,
    removedAt: true,
  })
  .extend({ content: artifactGoldenContentSchema.pick({ question: true }) });
export type IExperimentQuestion = z.infer<typeof experimentQuestionSchema>;

export interface IExperimentDetails {
  experiment: IReviewedArtifactExperiment;
  /** The experiment to compare with, if there is one. */
  baseline?: IReviewedArtifactExperiment;
  /** Everything it can be compared with, newest first. */
  baselines: IAdminArtifactExperiment[];
  /** The experiments that repeated this one on "test". */
  confirmations: IAdminArtifactExperiment[];
  testExperimentCount: number;
  questions: ReadonlyMap<string, IExperimentQuestion>;
  labels: GoldenLabels;
}

function experiments() {
  return getAdminFirestore().collection(ARTIFACT_EXPERIMENTS_COLLECTION);
}

/** The checks whose wording differs from what evaluations use with this model. */
export function listChangedChecks({
  model,
  wording,
}: Pick<
  IArtifactExperimentRequest,
  'model' | 'wording'
>): ArtifactGoldenCheck[] {
  const shipped = shippedRubricWording(model);
  return ARTIFACT_GOLDEN_CHECKS.filter(
    (check) => wording[check] !== shipped[check],
  );
}

export async function listExperiments(): Promise<IAdminArtifactExperiment[]> {
  await requireAdminSession();
  const { docs } = await experiments()
    .orderBy('createdAt', 'desc')
    .limit(LIST_LIMIT)
    .get();
  return docs.flatMap((doc) => {
    const experiment = artifactExperimentSchema.safeParse(doc.data()).data;
    return experiment ? [{ ...experiment, id: doc.id }] : [];
  });
}

async function readReviews(
  experiment: IAdminArtifactExperiment,
): Promise<IReviewedArtifactExperiment> {
  const { id, status, answered } = experiment;
  if (!answered || status === 'queued' || status === 'running')
    return { ...experiment, reviews: [] };
  const { docs } = await experiments()
    .doc(id)
    .collection(ARTIFACT_EXPERIMENT_REVIEWS)
    .get();
  return {
    ...experiment,
    reviews: docs.flatMap(
      (doc) => artifactExperimentReviewSchema.safeParse(doc.data()).data ?? [],
    ),
  };
}

export async function listReviewedExperiments(): Promise<
  IReviewedArtifactExperiment[]
> {
  return Promise.all((await listExperiments()).map(readReviews));
}

export async function readExperiment(
  id: string,
): Promise<IAdminArtifactExperiment | undefined> {
  await requireAdminSession();
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) return undefined;
  const snapshot = await experiments().doc(id).get();
  const experiment = artifactExperimentSchema.safeParse(snapshot.data()).data;
  return experiment && { ...experiment, id };
}

/** The current labels, which decide the scores of old experiments too. */
export async function readGoldenLabels(): Promise<GoldenLabels> {
  const cases = await listGoldenCases();
  return new Map(
    cases.flatMap(({ id, checks, removedAt }) =>
      removedAt ? [] : [[id, checks]],
    ),
  );
}

async function readQuestions(
  caseIds: readonly string[],
): Promise<ReadonlyMap<string, IExperimentQuestion>> {
  // getAll needs at least one document.
  if (!caseIds.length) return new Map();
  const cases = getAdminFirestore().collection(
    ARTIFACT_GOLDEN_CASES_COLLECTION,
  );
  const snapshots = await getAdminFirestore().getAll(
    ...caseIds.map((caseId) => cases.doc(caseId)),
    {
      fieldMask: [
        'evaluationId',
        'quizTitle',
        'questionIndex',
        'checks',
        'removedAt',
        'content.question',
      ],
    },
  );
  return new Map(
    snapshots.flatMap((snapshot): [string, IExperimentQuestion][] => {
      const question = experimentQuestionSchema.safeParse(snapshot.data()).data;
      return question && !question.removedAt ? [[snapshot.id, question]] : [];
    }),
  );
}

/** Compares with the live reviewer, unless another experiment on the same split is asked for. */
export async function readExperimentDetails(
  id: string,
  baselineId?: string,
): Promise<IExperimentDetails | undefined> {
  const experiment = await readExperiment(id);
  if (!experiment) return undefined;
  const [all, { rubricModel }, questions] = await Promise.all([
    listExperiments(),
    readArtifactEvaluationSettings(),
    readQuestions(experiment.caseIds),
  ]);
  const baselines = all.filter(
    ({ id: otherId, split, status, answered }) =>
      otherId !== id &&
      split === experiment.split &&
      (status === 'completed' || status === 'stopped') &&
      answered > 0,
  );
  const baseline =
    baselines.find((other) => other.id === baselineId) ??
    baselines.find(
      (other) =>
        other.status === 'completed' &&
        other.model === rubricModel &&
        !listChangedChecks(other).length,
    );
  const [reviewed, reviewedBaseline] = await Promise.all([
    readReviews(experiment),
    baseline && readReviews(baseline),
  ]);
  return {
    experiment: reviewed,
    baseline: reviewedBaseline,
    baselines,
    confirmations: all.filter(({ confirms }) => confirms === id),
    testExperimentCount: all.filter(({ split }) => split === 'test').length,
    questions,
    labels: new Map(
      [...questions].map(([caseId, { checks }]) => [caseId, checks]),
    ),
  };
}

/** A trigger then queues it. */
async function addExperiment(
  request: IArtifactExperimentRequest,
  scope: Pick<IArtifactExperiment, 'split' | 'confirms'>,
  createdBy: string,
): Promise<string> {
  const now = new Date().toISOString();
  const experiment: IArtifactExperiment = {
    ...request,
    ...scope,
    artifactKind: 'diagramQuiz',
    createdBy,
    createdAt: now,
    updatedAt: now,
    status: 'queued',
    caseIds: [],
    answered: 0,
    costUsd: 0,
    attempts: 0,
  };
  const ref = experiments().doc();
  await ref.set(experiment);
  return ref.id;
}

/** New experiments always use "dev", so that "test" stays a fair final check. */
export async function createExperiment(input: unknown): Promise<string> {
  const { uid } = await requireAdminSession();
  const request = artifactExperimentRequestSchema.safeParse(input);
  if (!request.success)
    throw new ExperimentError(
      request.error.issues
        .map(({ path, message }) => `${path.join('.')}: ${message}`)
        .join(' '),
    );
  return addExperiment(request.data, { split: 'dev' }, uid);
}

/** Repeats a completed "dev" experiment on "test", with nothing changed. */
export async function confirmExperiment(id: string): Promise<string> {
  const { uid } = await requireAdminSession();
  const experiment = await readExperiment(id);
  if (experiment?.split !== 'dev' || experiment.status !== 'completed')
    throw new ExperimentError(
      'Only a completed experiment on the dev split can be confirmed.',
    );
  // Keeps only what an admin chooses.
  const request = artifactExperimentRequestSchema.parse(experiment);
  return addExperiment(request, { split: 'test', confirms: id }, uid);
}
