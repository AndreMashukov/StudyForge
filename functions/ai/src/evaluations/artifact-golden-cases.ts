import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { ARTIFACT_GOLDEN_CASES_COLLECTION } from '@shared-types/artifact-golden-cases';
import {
  GOLDEN_SYNC_TIMEOUT_SECONDS,
  syncGoldenCase,
} from '@study-forge/backend-evaluations/golden-dataset';
import { langsmithApiKey } from '../langsmith-secret';

/** Copies each labeled question to LangSmith, and removes it there when the label goes away. */
export const syncArtifactGoldenCase = onDocumentWritten(
  {
    document: `${ARTIFACT_GOLDEN_CASES_COLLECTION}/{caseId}`,
    region: 'asia-east1',
    retry: true,
    secrets: [langsmithApiKey],
    timeoutSeconds: GOLDEN_SYNC_TIMEOUT_SECONDS,
    // One event at a time, so that an earlier label cannot overwrite a later one.
    maxInstances: 1,
    concurrency: 1,
  },
  (event) => syncGoldenCase(event.params.caseId, langsmithApiKey.value()),
);
