import {
  onDocumentCreated,
  onDocumentUpdated,
} from 'firebase-functions/v2/firestore';
import { ARTIFACT_EVALUATIONS_COLLECTION } from '@shared-types/artifact-evaluations';
import {
  enqueueArtifactEvaluation,
  requestTerminalEvaluation,
  terminalDiagramQuizGeneration,
  terminalExternalDiagramQuizGeneration,
} from '@study-forge/backend-evaluations/evaluation-store';

/** A terminal generation job causes a new, independent evaluation request. */
export const requestCompletedArtifactEvaluation = onDocumentUpdated(
  {
    document: 'users/{userId}/generationJobs/{jobId}',
    region: 'asia-east1',
    retry: true,
  },
  async (event) => {
    const generation = terminalDiagramQuizGeneration(
      event.params.userId,
      event.params.jobId,
      event.data?.before.data(),
      event.data?.after.data(),
      event.time,
    );
    if (generation) await requestTerminalEvaluation(generation);
  },
);

/** Direct external API quizzes have no generation job. Observe their persisted terminal status. */
export const requestExternalDiagramQuizEvaluation = onDocumentUpdated(
  {
    document: 'users/{userId}/diagramQuizzes/{recordId}',
    region: 'asia-east1',
    retry: true,
  },
  async (event) => {
    const generation = terminalExternalDiagramQuizGeneration(
      event.params.userId,
      event.params.recordId,
      event.data?.before.data(),
      event.data?.after.data(),
      event.time,
    );
    if (generation) await requestTerminalEvaluation(generation);
  },
);

export const enqueueRequestedArtifactEvaluation = onDocumentCreated(
  {
    document: `${ARTIFACT_EVALUATIONS_COLLECTION}/{evaluationId}`,
    region: 'asia-east1',
    retry: true,
  },
  async (event) => {
    if (event.data?.get('status') === 'queued')
      await enqueueArtifactEvaluation(event.params.evaluationId);
  },
);
