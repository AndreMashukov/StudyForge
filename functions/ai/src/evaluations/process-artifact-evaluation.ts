import { ARTIFACT_EVALUATION_RUBRIC } from '@shared-types/artifact-evaluations';
import { onTaskDispatched } from 'firebase-functions/v2/tasks';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { logger } from 'firebase-functions/v2';
import { evaluationApiKey } from '../evaluation-secret';
import { langsmithApiKey } from '../langsmith-secret';
import {
  claimEvaluation,
  updateClaimedEvaluation,
  readEvaluationSettings,
  requestTerminalEvaluation,
  EvaluationBudgetExceeded,
  MAX_EVALUATION_ATTEMPTS,
  reconcileArtifactEvaluations,
} from '@study-forge/backend-evaluations/evaluation-store';
import { reconcileArtifactExperiments } from '@study-forge/backend-evaluations/experiment-store';
import { evaluateDiagramQuiz } from '@study-forge/backend-evaluations/evaluate-diagram-quiz';
import { publishStoredEvaluationFeedback } from '@study-forge/backend-evaluations/evaluation-feedback';

export const processArtifactEvaluation = onTaskDispatched<{
  evaluationId: string;
}>(
  {
    region: 'asia-east1',
    secrets: [evaluationApiKey, langsmithApiKey],
    retryConfig: {
      maxAttempts: MAX_EVALUATION_ATTEMPTS,
      minBackoffSeconds: 30,
      maxBackoffSeconds: 300,
    },
    rateLimits: { maxConcurrentDispatches: 1, maxDispatchesPerSecond: 0.2 },
    timeoutSeconds: 540,
    memory: '1GiB',
  },
  async (request) => {
    const id = request.data.evaluationId;
    if (typeof id !== 'string' || !id || id.includes('/')) return;
    const settings = await readEvaluationSettings();
    const claim = await claimEvaluation(id, settings);
    const publishFeedback = async () => {
      if (settings.enabled)
        await publishStoredEvaluationFeedback(
          id,
          langsmithApiKey.value(),
          settings.extendTraceRetention,
        ).catch(() => {
          logger.warn(
            'Artifact evaluation feedback attempt could not be completed',
            { evaluationId: id },
          );
        });
    };
    if (!claim) {
      await publishFeedback();
      return;
    }
    const { evaluation, executionId } = claim;
    try {
      if (evaluation.rubricVersion !== ARTIFACT_EVALUATION_RUBRIC) {
        await requestTerminalEvaluation({
          userId: evaluation.userId,
          recordId: evaluation.recordId,
          jobId: evaluation.jobId,
          generationStatus: evaluation.generationStatus,
          generationAt: evaluation.generationAt,
        });
        await updateClaimedEvaluation(id, executionId, {
          status: 'skipped',
          leaseUntil: 0,
          lastError: 'Queued again under the current rubric',
        });
        return;
      }
      const result = await evaluateDiagramQuiz({
        evaluation,
        apiKey: evaluationApiKey.value(),
        langsmithKey: langsmithApiKey.value(),
      });
      const saved = await updateClaimedEvaluation(id, executionId, {
        status: result.issues.length ? 'partial' : 'completed',
        result,
        leaseUntil: 0,
        retryAfter: 0,
        lastError: '',
        feedbackStatus:
          result.traceId && result.traceProjectId
            ? 'pending'
            : 'not_applicable',
      });
      if (saved) await publishFeedback();
      logger.info('Artifact evaluation finished', {
        evaluationId: id,
        verdict: result.verdict,
      });
    } catch (error) {
      if (error instanceof EvaluationBudgetExceeded) {
        await updateClaimedEvaluation(id, executionId, {
          status: 'deferred',
          attempts: evaluation.attempts - 1,
          retryAfter: error.retryAfter,
          leaseUntil: 0,
          lastError: 'Daily evaluation request limit reached',
        });
        return;
      }
      const exhausted = evaluation.attempts >= MAX_EVALUATION_ATTEMPTS;
      const message =
        error instanceof Error &&
        /^(Evaluation provider HTTP \d+|Generation trace not available yet|Evaluation requires more requests than the daily limit|Evaluation provider key is unavailable|Evaluations disabled)$/.test(
          error.message,
        )
          ? error.message
          : 'Evaluation processing failed';
      await updateClaimedEvaluation(id, executionId, {
        status: exhausted ? 'failed' : 'queued',
        leaseUntil: 0,
        lastError: message,
      });
      logger.warn('Artifact evaluation attempt failed', {
        evaluationId: id,
        attempts: evaluation.attempts,
        message,
      });
      if (!exhausted) throw new Error(message);
    }
  },
);

export const reconcileArtifactEvaluationsSchedule = onSchedule(
  { region: 'asia-east1', schedule: 'every 60 minutes' },
  async () => {
    // Experiments do not depend on whether automatic evaluations are on, or can be read.
    const results = await Promise.allSettled([
      reconcileArtifactEvaluations(),
      reconcileArtifactExperiments(),
    ]);
    for (const result of results)
      if (result.status === 'rejected') throw result.reason;
  },
);
