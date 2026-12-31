/** Tries a rubric reviewer on the golden dataset, as an admin asked for. */
import { getFirestore } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions/v2';
import { Client } from 'langsmith';
import type { Example } from 'langsmith/schemas';
import { isDecisionRubricModel } from '@shared-types/artifact-evaluations';
import type {
  IArtifactExperiment,
  IArtifactExperimentReview,
} from '@shared-types/artifact-experiments';
import {
  ARTIFACT_GOLDEN_CASES_COLLECTION,
  ARTIFACT_GOLDEN_CHECKS,
  ARTIFACT_GOLDEN_DATASET,
  artifactGoldenCaseSchema,
  joinLessonTexts,
  type IArtifactGoldenCase,
} from '@shared-types/artifact-golden-cases';
import {
  DECISION_RUBRIC_THRESHOLD,
  shippedRubricWording,
} from '@shared-types/diagram-quiz-rubric-wording';
import { deterministicUuid } from './deterministic-uuid';
import { recordExperiment } from './experiment-recorder';
import {
  claimExperiment,
  claimExperimentCopy,
  enqueueArtifactExperiment,
  finishExperimentCopy,
  MAX_EXPERIMENT_ATTEMPTS,
  readExperimentReviews,
  updateClaimedExperiment,
  type IClaimedExperiment,
} from './experiment-store';
import {
  createGoldenReviewer,
  groupByQuiz,
  reviewGoldenQuiz,
  ReviewerRefusedError,
  type IGoldenQuestion,
} from './golden-reviewer';

/**
 * No review starts after this. The time limit is 30 minutes, and one review with all its retries
 * can take 15.5.
 */
const HAND_OVER_AFTER_MS = 12 * 60_000;
const LANGSMITH_DEADLINE_MS = 5 * 60_000;

interface IExperimentKeys {
  openRouter: string;
  langsmith: string;
}

interface ILabeledCase {
  caseId: string;
  goldenCase: IArtifactGoldenCase;
}

/** Leaves out questions whose label was removed since the experiment began. */
async function readLabeledCases(
  caseIds: readonly string[],
): Promise<ILabeledCase[]> {
  const db = getFirestore();
  const snapshots = await db.getAll(
    ...caseIds.map((id) =>
      db.collection(ARTIFACT_GOLDEN_CASES_COLLECTION).doc(id),
    ),
  );
  return snapshots.flatMap((snapshot) => {
    const goldenCase = artifactGoldenCaseSchema.safeParse(snapshot.data()).data;
    return goldenCase && !goldenCase.removedAt
      ? [{ caseId: snapshot.id, goldenCase }]
      : [];
  });
}

function toQuestion({
  caseId,
  goldenCase: { content, questionIndex },
}: ILabeledCase): IGoldenQuestion {
  return {
    caseId,
    questionIndex,
    question: content.question,
    lesson: joinLessonTexts(content.lessons),
    instructions: content.instructions,
  };
}

async function finish(
  claim: IClaimedExperiment,
  status: 'completed' | 'stopped' | 'failed',
  patch: Partial<IArtifactExperiment> = {},
): Promise<void> {
  const isCopied = status !== 'failed' && Boolean(patch.answered);
  const saved = await updateClaimedExperiment(claim, {
    ...patch,
    status,
    leaseUntil: 0,
    ...(isCopied ? { copy: { status: 'pending', attempts: 0 } } : {}),
  });
  logger.info('Experiment ended', { experimentId: claim.id, status });
  if (saved && isCopied)
    await enqueueArtifactExperiment(claim.id, `copy-${claim.executionId}`);
}

/** Does the reviews that are missing. */
async function runExperiment(
  claim: IClaimedExperiment,
  apiKey: string,
): Promise<void> {
  const { id, executionId, experiment } = claim;
  const { model, wording, repetitions, budgetUsd } = experiment;
  const startedAt = Date.now();
  let { answered, costUsd } = experiment;
  const reviews = await readExperimentReviews(id);
  const reviewer = createGoldenReviewer({
    apiKey,
    model,
    isDecisionModel: isDecisionRubricModel(model),
    wording,
  });
  const failUnanswered = () =>
    finish(claim, 'failed', {
      error: `The model never gave a usable reply. The last problem: ${reviews.at(-1)?.problem ?? 'unknown'}.`,
    });
  const cases = await readLabeledCases(experiment.caseIds);
  const quizzes = groupByQuiz(cases.map(toQuestion));
  if (!quizzes.length)
    return finish(claim, 'failed', {
      error: 'The labels of all its questions have been removed.',
    });

  for (let repetition = 0; repetition < repetitions; repetition += 1) {
    // More repetitions would only take hours to fail in the same way.
    if (repetition > 0 && !answered) return failUnanswered();
    for (const quiz of quizzes) {
      const isDone = reviews.some(
        (review) =>
          review.quizKey === quiz.key && review.repetition === repetition,
      );
      if (isDone) continue;
      if (costUsd >= budgetUsd) return finish(claim, 'stopped', { answered });
      if (Date.now() - startedAt >= HAND_OVER_AFTER_MS) {
        const released = await updateClaimedExperiment(claim, {
          status: 'queued',
          leaseUntil: 0,
          attempts: experiment.attempts - 1,
        });
        if (released) await enqueueArtifactExperiment(id, `run-${executionId}`);
        return;
      }
      let review: IArtifactExperimentReview;
      try {
        const {
          answers,
          problem,
          costUsd: cost,
        } = await reviewGoldenQuiz(quiz, reviewer, (attempt, reason) =>
          logger.warn('Experiment review attempt failed', {
            experimentId: id,
            attempt,
            reason,
          }),
        );
        costUsd += cost;
        answered += answers.length;
        review = {
          quizKey: quiz.key,
          repetition,
          answers,
          ...(problem ? { problem } : {}),
        };
      } catch (error) {
        if (!(error instanceof ReviewerRefusedError)) throw error;
        return finish(claim, 'failed', {
          costUsd: costUsd + error.costUsd,
          error: `OpenRouter refused the request (${error.message}). Check the model ID, and the credits and key of the evaluation account.`,
        });
      }
      const isStillOurs = await updateClaimedExperiment(
        claim,
        { answered, costUsd },
        review,
      );
      if (!isStillOurs) return;
      reviews.push(review);
    }
  }
  return answered ? finish(claim, 'completed', { answered }) : failUnanswered();
}

/** Removes what an earlier attempt left, as LangSmith gives every experiment a new name. */
async function deleteEarlierCopies(
  client: Client,
  experimentId: string,
): Promise<void> {
  // Does not rely on the filter alone, because deleting cannot be undone.
  for await (const project of client.listProjects({
    referenceDatasetName: ARTIFACT_GOLDEN_DATASET,
    metadata: { experimentId },
  }))
    if (project.extra?.metadata?.experimentId === experimentId)
      await client.deleteProject({ projectId: project.id });
}

/** Throws until LangSmith has the current label of every question that still has one. */
async function readLabeledExamples(
  client: Client,
  caseIds: readonly string[],
): Promise<{ examples: Example[]; casesByExample: Map<string, string> }> {
  const labeled = (await readLabeledCases(caseIds)).filter(
    ({ goldenCase }) => Object.keys(goldenCase.checks).length > 0,
  );
  if (!labeled.length)
    throw new Error('The labels of all its questions have been removed');
  const waiting = labeled.filter(
    ({ goldenCase }) => goldenCase.syncedVersion !== goldenCase.version,
  ).length;
  if (waiting)
    throw new Error(
      `${waiting} of ${labeled.length} labels are still on their way to LangSmith`,
    );
  const casesByExample = new Map(
    labeled.map(({ caseId }) => [deterministicUuid(caseId), caseId]),
  );
  // By ID, because a question can have moved to the other split since.
  const examples: Example[] = [];
  for await (const example of client.listExamples({
    datasetName: ARTIFACT_GOLDEN_DATASET,
  }))
    if (casesByExample.has(example.id)) examples.push(example);
  if (examples.length < labeled.length)
    throw new Error(
      `${labeled.length - examples.length} of ${labeled.length} questions are missing from the LangSmith dataset`,
    );
  return { examples, casesByExample };
}

async function copyToLangSmith(
  id: string,
  { model, split, wording, repetitions, caseIds }: IArtifactExperiment,
  apiKey: string,
): Promise<string> {
  const client = new Client({
    apiKey,
    fetchOptions: { signal: AbortSignal.timeout(LANGSMITH_DEADLINE_MS) },
  });
  const [{ examples, casesByExample }, reviews] = await Promise.all([
    readLabeledExamples(client, caseIds),
    readExperimentReviews(id),
  ]);
  await deleteEarlierCopies(client, id);

  const shipped = shippedRubricWording(model);
  const changed = ARTIFACT_GOLDEN_CHECKS.filter(
    (check) => wording[check] !== shipped[check],
  );
  const projectId = await recordExperiment({
    client,
    examples,
    repetitions,
    threshold: DECISION_RUBRIC_THRESHOLD,
    experimentPrefix: `${model.split('/').pop()}-${split}`,
    metadata: {
      experimentId: id,
      model,
      split,
      ...(isDecisionRubricModel(model)
        ? { threshold: DECISION_RUBRIC_THRESHOLD }
        : {}),
      ...(changed.length
        ? {
            criteria: Object.fromEntries(
              changed.map((check) => [check, wording[check]]),
            ),
          }
        : {}),
    },
    readAnswer: async (exampleId, repetition) =>
      reviews
        .filter((review) => review.repetition === repetition)
        .flatMap(({ answers }) => answers)
        .find(({ caseId }) => caseId === casesByExample.get(exampleId)),
  });
  const datasetUrl = await client.getDatasetUrl({
    datasetName: ARTIFACT_GOLDEN_DATASET,
  });
  return `${datasetUrl}/compare?selectedSessions=${projectId}`;
}

async function copyExperiment(id: string, apiKey: string): Promise<void> {
  const claim = await claimExperimentCopy(id);
  if (!claim) return;
  let url: string | undefined;
  try {
    url = await copyToLangSmith(id, claim.experiment, apiKey);
  } catch (error) {
    // The answers are safe. The hourly schedule tries again.
    logger.warn('Experiment could not be copied to LangSmith', {
      experimentId: id,
      reason: error instanceof Error ? error.message.slice(0, 200) : 'unknown',
    });
  }
  await finishExperimentCopy(claim, url);
}

/** Runs an experiment, or copies one that has ended. Safe to call any number of times. */
export async function processExperiment(
  id: string,
  keys: IExperimentKeys,
): Promise<void> {
  const claim = await claimExperiment(id);
  if (!claim) return copyExperiment(id, keys.langsmith);
  try {
    await runExperiment(claim, keys.openRouter);
  } catch (error) {
    const isLast = claim.experiment.attempts >= MAX_EXPERIMENT_ATTEMPTS;
    await updateClaimedExperiment(claim, {
      status: isLast ? 'failed' : 'queued',
      leaseUntil: 0,
      ...(isLast ? { error: 'The experiment failed unexpectedly.' } : {}),
    });
    logger.error('Experiment attempt failed', {
      experimentId: id,
      attempts: claim.experiment.attempts,
      reason: error instanceof Error ? error.message.slice(0, 200) : 'unknown',
    });
    if (!isLast) throw new Error('Experiment attempt failed');
  }
}
