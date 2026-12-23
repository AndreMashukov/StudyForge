import type { IArtifactEvaluation } from '@shared-types';

export function EvaluationStatus({
  evaluation,
}: {
  evaluation: IArtifactEvaluation;
}) {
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
      : status === 'partial'
        ? 'Partial evaluation'
        : status === 'failed'
          ? 'Evaluator failed'
          : status[0].toUpperCase() + status.slice(1);
  const color =
    verdict === 'blocker' || status === 'failed'
      ? 'border-destructive/30 text-destructive bg-destructive/10'
      : status === 'completed' && verdict === 'pass'
        ? 'border-emerald-500/30 text-emerald-600 dark:text-emerald-400 bg-emerald-500/10'
        : 'border-border bg-muted text-muted-foreground';
  return (
    <span
      className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-medium whitespace-nowrap ${color}`}
    >
      {label}
    </span>
  );
}
