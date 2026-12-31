import type { ArtifactExperimentStatus } from '@shared-types/artifact-experiments';
import { StatusBadge, type StatusTone } from '@admin/components/ui/StatusBadge';

const STATUSES: Record<
  ArtifactExperimentStatus,
  { label: string; tone: StatusTone }
> = {
  queued: { label: 'Queued', tone: 'info' },
  running: { label: 'Running', tone: 'info' },
  completed: { label: 'Completed', tone: 'success' },
  stopped: { label: 'Stopped at the limit', tone: 'warning' },
  failed: { label: 'Failed', tone: 'danger' },
};

interface IExperimentStatusProps {
  status: ArtifactExperimentStatus;
}

export function ExperimentStatus({ status }: IExperimentStatusProps) {
  const { label, tone } = STATUSES[status];
  return <StatusBadge tone={tone}>{label}</StatusBadge>;
}
