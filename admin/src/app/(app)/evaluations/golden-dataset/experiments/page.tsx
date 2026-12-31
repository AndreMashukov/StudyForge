import Link from 'next/link';
import { ArrowLeft, FlaskConical } from 'lucide-react';
import {
  scoreExperiment,
  type GoldenLabels,
} from '@shared-types/artifact-experiments';
import { DECISION_RUBRIC_THRESHOLD } from '@shared-types/diagram-quiz-rubric-wording';
import { AdminPageHeader } from '@admin/components/layout/AdminPageHeader';
import { buttonVariants } from '@admin/components/ui/Button';
import { Card } from '@admin/components/ui/Card';
import {
  Table,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@admin/components/ui/Table';
import {
  listChangedChecks,
  listReviewedExperiments,
  readGoldenLabels,
  type IReviewedArtifactExperiment,
} from '@admin/data/artifact-experiments';
import { formatUsd } from '../../_components/generation-metrics';
import { describeRubricCheck } from '../../_components/rubric-labels';
import { GoldenDatasetTabs } from '../_components/GoldenDatasetTabs';
import { AutoRefresh } from './_components/AutoRefresh';
import { formatAverage, formatDate } from './_components/experiment-format';
import { ExperimentStatus } from './_components/ExperimentStatus';

export const dynamic = 'force-dynamic';

interface IExperimentRowProps {
  experiment: IReviewedArtifactExperiment;
  labels: GoldenLabels;
}

function ExperimentRow({ experiment, labels }: IExperimentRowProps) {
  const { id, model, note, split, status, createdAt, costUsd } = experiment;
  const changed = listChangedChecks(experiment);
  const isOver = status !== 'queued' && status !== 'running';
  const { questions, total } = scoreExperiment(
    experiment,
    labels,
    DECISION_RUBRIC_THRESHOLD,
  );
  const hasScore = isOver && questions > 0;
  return (
    <TableRow>
      <TableCell className="whitespace-nowrap tabular-nums text-muted-foreground">
        {formatDate(createdAt)}
      </TableCell>
      <TableCell className="max-w-xs">
        <Link
          href={`/evaluations/golden-dataset/experiments/${id}`}
          className="break-words font-medium hover:text-primary hover:underline"
        >
          {model}
        </Link>
        {note && (
          <p className="line-clamp-2 break-words text-xs text-muted-foreground">
            {note}
          </p>
        )}
      </TableCell>
      <TableCell className="text-muted-foreground">
        {changed.length
          ? changed.map(describeRubricCheck).join(', ')
          : 'As shipped'}
      </TableCell>
      <TableCell>{split}</TableCell>
      <TableCell className="whitespace-nowrap tabular-nums">
        {hasScore ? `${formatAverage(total.found)} of ${total.labeled}` : '—'}
      </TableCell>
      <TableCell className="whitespace-nowrap tabular-nums">
        {hasScore
          ? `${formatAverage(total.falseAlarms)} of ${total.fine}`
          : '—'}
      </TableCell>
      <TableCell className="tabular-nums">{formatUsd(costUsd)}</TableCell>
      <TableCell>
        <ExperimentStatus status={status} />
      </TableCell>
    </TableRow>
  );
}

export default async function ExperimentsPage() {
  const [experiments, labels] = await Promise.all([
    listReviewedExperiments(),
    readGoldenLabels(),
  ]);
  const isActive = experiments.some(
    ({ status }) => status === 'queued' || status === 'running',
  );
  return (
    <div className="min-w-0 space-y-5 px-4 pb-6 pt-4 md:px-0">
      {isActive && <AutoRefresh />}
      <Link
        href="/evaluations"
        className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-primary"
      >
        <ArrowLeft className="size-4" aria-hidden="true" /> Evaluations
      </Link>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <AdminPageHeader
          title="Golden dataset"
          description="Try another reviewer model or wording on the labeled questions. The live evaluations stay as they are."
        />
        <Link
          href="/evaluations/golden-dataset/experiments/new"
          className={buttonVariants()}
        >
          New experiment
        </Link>
      </div>
      <GoldenDatasetTabs active="experiments" />
      <Card className="overflow-hidden">
        <Table className="min-w-[960px]">
          <TableHeader>
            <tr>
              <TableHead>Started</TableHead>
              <TableHead>Reviewer</TableHead>
              <TableHead>Changed wording</TableHead>
              <TableHead>Split</TableHead>
              <TableHead>Problems found</TableHead>
              <TableHead>False alarms</TableHead>
              <TableHead>Cost</TableHead>
              <TableHead>Status</TableHead>
            </tr>
          </TableHeader>
          <tbody>
            {experiments.map((experiment) => (
              <ExperimentRow
                key={experiment.id}
                experiment={experiment}
                labels={labels}
              />
            ))}
            {!experiments.length && (
              <tr>
                <TableCell colSpan={8} className="py-12 text-center">
                  <FlaskConical
                    className="mx-auto mb-2 size-6 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <p className="font-medium">No experiments yet</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Start with the live reviewer and its shipped wording. Later
                    experiments are then compared with it.
                  </p>
                </TableCell>
              </tr>
            )}
          </tbody>
        </Table>
      </Card>
      <p className="text-xs text-muted-foreground">
        Scores are averages per run, measured against the current labels.
      </p>
    </div>
  );
}
