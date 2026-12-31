import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { onTaskDispatched } from 'firebase-functions/v2/tasks';
import { ARTIFACT_EXPERIMENTS_COLLECTION } from '@shared-types/artifact-experiments';
import {
  enqueueArtifactExperiment,
  EXPERIMENT_TIMEOUT_SECONDS,
  MAX_EXPERIMENT_ATTEMPTS,
} from '@study-forge/backend-evaluations/experiment-store';
import { processExperiment } from '@study-forge/backend-evaluations/run-experiment';
import { evaluationApiKey } from '../evaluation-secret';
import { langsmithApiKey } from '../langsmith-secret';

/** The admin app only writes the document. */
export const enqueueRequestedArtifactExperiment = onDocumentCreated(
  {
    document: `${ARTIFACT_EXPERIMENTS_COLLECTION}/{experimentId}`,
    region: 'asia-east1',
    retry: true,
  },
  async (event) => {
    if (event.data?.get('status') === 'queued')
      await enqueueArtifactExperiment(event.params.experimentId);
  },
);

/** One experiment at a time, so that rate limits are hit less often. */
export const processArtifactExperiment = onTaskDispatched<{
  experimentId: string;
}>(
  {
    region: 'asia-east1',
    secrets: [evaluationApiKey, langsmithApiKey],
    retryConfig: {
      maxAttempts: MAX_EXPERIMENT_ATTEMPTS,
      minBackoffSeconds: 30,
      maxBackoffSeconds: 300,
    },
    rateLimits: { maxConcurrentDispatches: 1, maxDispatchesPerSecond: 0.2 },
    timeoutSeconds: EXPERIMENT_TIMEOUT_SECONDS,
    memory: '1GiB',
  },
  async (request) => {
    const id = request.data.experimentId;
    if (typeof id !== 'string' || !id || id.includes('/')) return;
    await processExperiment(id, {
      openRouter: evaluationApiKey.value(),
      langsmith: langsmithApiKey.value(),
    });
  },
);
