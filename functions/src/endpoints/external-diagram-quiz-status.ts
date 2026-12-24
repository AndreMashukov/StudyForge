import type { ServerResponse } from 'node:http';
import { logger } from 'firebase-functions/v2';
import { FirestorePaths } from '@study-forge/backend-core/lib/firestore-paths';

// Leave time to fetch the result and respond before the 300-second HTTP deadline.
const EXTERNAL_DIAGRAM_QUIZ_WAIT_MS = 240_000;

type ExternalDiagramQuizStatus =
  | { status: 'pending' | 'completed' }
  | { status: 'failed'; error?: string };

export function waitForExternalDiagramQuiz(
  userId: string,
  jobId: string,
  requestStartedAt: number,
  response: ServerResponse,
): Promise<ExternalDiagramQuizStatus> {
  const remainingMs = requestStartedAt + EXTERNAL_DIAGRAM_QUIZ_WAIT_MS - Date.now();
  if (remainingMs <= 0 || response.destroyed) {
    return Promise.resolve({ status: 'pending' });
  }

  return new Promise((resolve) => {
    const finish = (result: ExternalDiagramQuizStatus) => {
      clearTimeout(timer);
      unsubscribe();
      response.off('close', onClose);
      resolve(result);
    };
    const onClose = () => finish({ status: 'pending' });
    const timer = setTimeout(onClose, remainingMs);
    response.once('close', onClose);

    const unsubscribe = FirestorePaths.generationJob(userId, jobId).onSnapshot(
      (snapshot) => {
        const status = snapshot.get('status');
        if (status === 'completed') finish({ status });
        if (status === 'failed') finish({ status, error: snapshot.get('error') });
      },
      (error) => {
        logger.warn('Could not watch queued external diagram quiz', { jobId, error: error.message });
        finish({ status: 'pending' });
      },
    );
  });
}
