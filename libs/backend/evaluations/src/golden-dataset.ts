import { getFirestore } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions/v2';
import { Client } from 'langsmith';
import type { ExampleCreate } from 'langsmith/schemas';
import {
  ARTIFACT_GOLDEN_CASES_COLLECTION,
  ARTIFACT_GOLDEN_DATASET,
  artifactGoldenCaseSchema,
  joinLessonTexts,
  type IArtifactGoldenCase,
} from '@shared-types/artifact-golden-cases';
import { deterministicUuid } from './deterministic-uuid';

/** The time limit of the trigger. */
export const GOLDEN_SYNC_TIMEOUT_SECONDS = 120;
/**
 * When to give up on LangSmith. A run that exceeds the time limit is not stopped, and could still
 * copy a question that a later run has removed.
 */
const LANGSMITH_DEADLINE_MS = 90_000;

function isNotFound(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    error.status === 404
  );
}

async function findOrCreateDataset(client: Client): Promise<string> {
  const datasetName = ARTIFACT_GOLDEN_DATASET;
  const dataset = (await client.hasDataset({ datasetName }))
    ? await client.readDataset({ datasetName })
    : await client.createDataset(datasetName, {
        description:
          'Diagram quiz questions labeled by a person in the admin app, which keeps this copy up to date. Use "dev" for tuning and "test" for measuring.',
      });
  return dataset.id;
}

/** An update also brings back a removed example, whose ID could not be created again. */
async function copyExample(
  client: Client,
  example: ExampleCreate & { id: string },
): Promise<void> {
  try {
    await client.updateExample(example);
  } catch (error) {
    if (!isNotFound(error)) throw error;
    await client.createExample(example);
  }
}

/**
 * The first call takes the example out of the dataset but keeps it in earlier versions. The second
 * erases its content from those, and on its own would leave an empty example behind.
 */
async function removeExample(client: Client, id: string): Promise<void> {
  const ignoreMissing = (error: unknown) => {
    if (!isNotFound(error)) throw error;
  };
  await client.deleteExample(id).catch(ignoreMissing);
  await client.deleteExamples([id], { hardDelete: true }).catch(ignoreMissing);
}

function buildExample(caseId: string, goldenCase: IArtifactGoldenCase) {
  const { content, label, checks, generationModel } = goldenCase;
  return {
    inputs: {
      question: content.question,
      lesson: {
        title: content.lessons.map(({ title }) => title).join(' + '),
        content: joinLessonTexts(content.lessons),
      },
      instructions: content.instructions,
    },
    outputs: { ...label, checks },
    metadata: {
      caseId,
      quizTitle: goldenCase.quizTitle,
      questionIndex: goldenCase.questionIndex,
      ...(generationModel ? { generationModel } : {}),
      labeledAt: goldenCase.labeledAt,
    },
    split: goldenCase.split,
  };
}

/**
 * Makes LangSmith match a labeled question. Always works from the stored case, so late, repeated
 * and reordered events do no harm. Throws if LangSmith cannot be reached, so that the event is
 * retried.
 */
export async function syncGoldenCase(
  caseId: string,
  apiKey: string,
): Promise<void> {
  const db = getFirestore();
  const ref = db.collection(ARTIFACT_GOLDEN_CASES_COLLECTION).doc(caseId);
  const snapshot = await ref.get();
  const client = new Client({
    apiKey,
    fetchOptions: { signal: AbortSignal.timeout(LANGSMITH_DEADLINE_MS) },
  });
  const id = deterministicUuid(caseId);

  if (!snapshot.exists || snapshot.get('removedAt')) {
    await removeExample(client, id);
    await db.runTransaction(async (transaction) => {
      // The question may have been labeled again in the meantime.
      const current = await transaction.get(ref);
      if (current.get('removedAt')) transaction.delete(ref);
    });
    return;
  }

  const goldenCase = artifactGoldenCaseSchema.safeParse(snapshot.data()).data;
  if (!goldenCase) {
    logger.error('Labeled question is malformed', { caseId });
    return;
  }
  if (goldenCase.syncedVersion === goldenCase.version) return;
  if (goldenCase.label.rightOptions)
    await copyExample(client, {
      ...buildExample(caseId, goldenCase),
      id,
      dataset_id: await findOrCreateDataset(client),
    });
  else await removeExample(client, id);
  await ref.update({ syncedVersion: goldenCase.version });
}
