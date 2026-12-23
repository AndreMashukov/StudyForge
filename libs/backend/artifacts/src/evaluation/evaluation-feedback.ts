import {
  claimEvaluationFeedback,
  finishEvaluationFeedback,
} from './evaluation-store';
import { publishEvaluationFeedback } from './evaluate-diagram-quiz';

/** Publish saved results only. Feedback retries never execute the artifact evaluator. */
export async function publishStoredEvaluationFeedback(
  evaluationId: string,
  langsmithKey: string,
  extendTraceRetention: boolean,
): Promise<void> {
  const claim = await claimEvaluationFeedback(evaluationId);
  if (!claim) return;
  let status: 'published' | 'failed' | 'not_applicable' = 'failed';
  try {
    status = await publishEvaluationFeedback(
      evaluationId,
      claim.evaluation,
      claim.result,
      langsmithKey,
      extendTraceRetention,
    );
  } finally {
    await finishEvaluationFeedback(evaluationId, claim.executionId, status);
  }
}
