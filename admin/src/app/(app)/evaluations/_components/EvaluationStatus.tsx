import type { IArtifactEvaluation } from '@shared-types/artifact-evaluations';
import { StatusBadge, type StatusTone } from '@admin/components/ui/StatusBadge';

interface IEvaluationStatusProps {
  evaluation: IArtifactEvaluation;
}

export function EvaluationStatus({ evaluation }: IEvaluationStatusProps) {
  const status = evaluation.status;
  const verdict = evaluation.result?.verdict;
  const label =
    status === 'completed' && verdict
      ? {
          pass: 'Passed',
          review: 'Needs review',
          blocker: 'Blocker',
          unavailable: 'No quiz output',
        }[verdict]
      : {
          queued: 'Queued',
          running: 'Running',
          deferred: 'Deferred',
          completed: 'Completed',
          partial: 'Partial evaluation',
          failed: 'Evaluator failed',
          skipped: 'Skipped',
        }[status];
  const tone: StatusTone =
    verdict === 'blocker' || status === 'failed'
      ? 'danger'
      : status === 'completed' && verdict === 'pass'
        ? 'success'
        : status === 'partial' || status === 'deferred' || verdict === 'review'
          ? 'warning'
          : status === 'running' || status === 'queued'
            ? 'info'
            : 'neutral';
  return <StatusBadge tone={tone}>{label}</StatusBadge>;
}
