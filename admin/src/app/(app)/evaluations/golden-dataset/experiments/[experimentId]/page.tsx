import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  ArrowLeft,
  CircleDollarSign,
  ExternalLink,
  ListChecks,
  SearchCheck,
  TriangleAlert,
} from 'lucide-react';
import { isDecisionRubricModel } from '@shared-types/artifact-evaluations';
import { scoreExperiment } from '@shared-types/artifact-experiments';
import {
  DECISION_RUBRIC_THRESHOLD,
  shippedRubricWording,
} from '@shared-types/diagram-quiz-rubric-wording';
import { AdminPageHeader } from '@admin/components/layout/AdminPageHeader';
import { buttonVariants } from '@admin/components/ui/Button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@admin/components/ui/Card';
import { MetricCard } from '@admin/components/ui/MetricCard';
import { ProgressBar } from '@admin/components/ui/ProgressBar';
import { StatusBadge } from '@admin/components/ui/StatusBadge';
import { SubmitButton } from '@admin/components/ui/SubmitButton';
import {
  listChangedChecks,
  readExperimentDetails,
  type IAdminArtifactExperiment,
} from '@admin/data/artifact-experiments';
import { formatUsd } from '../../../_components/generation-metrics';
import { describeRubricCheck } from '../../../_components/rubric-labels';
import { AutoRefresh } from '../_components/AutoRefresh';
import { CutOffTable } from '../_components/CutOffTable';
import {
  formatAverage,
  formatDate,
  formatRange,
} from '../_components/experiment-format';
import { ExperimentComparison } from '../_components/ExperimentComparison';
import { ExperimentStatus } from '../_components/ExperimentStatus';
import { MisjudgedQuestions } from '../_components/MisjudgedQuestions';
import { confirmExperimentAction } from '../actions';

export const dynamic = 'force-dynamic';

const EXPERIMENTS_PATH = '/evaluations/golden-dataset/experiments';

interface IExperimentPageProps {
  params: Promise<{ experimentId: string }>;
  searchParams: Promise<{ baseline?: string }>;
}

interface IExperimentProps {
  experiment: IAdminArtifactExperiment;
}

function LangSmithCopy({ experiment: { copy } }: IExperimentProps) {
  if (!copy) return null;
  if (copy.status === 'failed')
    return (
      <StatusBadge tone="warning">Could not be copied to LangSmith</StatusBadge>
    );
  if (!copy.url) return <StatusBadge>Copying to LangSmith</StatusBadge>;
  return (
    <a
      href={copy.url}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline"
    >
      Open in LangSmith
      <ExternalLink className="size-3.5" aria-hidden="true" />
    </a>
  );
}

function ChangedWording({ experiment }: IExperimentProps) {
  const changed = listChangedChecks(experiment);
  if (!changed.length) return null;
  const shipped = shippedRubricWording(experiment.model);
  return (
    <Card>
      <CardHeader className="p-5">
        <CardTitle className="text-lg">Changed wording</CardTitle>
        <CardDescription>
          Where it differs from what the evaluations use now. To use it there,
          ship it as a commit.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5 px-5 pb-5">
        {changed.map((check) => (
          <div key={check} className="space-y-1.5 text-sm">
            <p className="font-medium first-letter:uppercase">
              {describeRubricCheck(check)}
            </p>
            <p className="whitespace-pre-wrap break-words">
              {experiment.wording[check]}
            </p>
            <details className="text-xs text-muted-foreground">
              <summary className="w-fit cursor-pointer hover:text-foreground">
                Shipped wording
              </summary>
              <p className="mt-1.5 whitespace-pre-wrap break-words">
                {shipped[check]}
              </p>
            </details>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

export default async function ExperimentPage({
  params,
  searchParams,
}: IExperimentPageProps) {
  const [{ experimentId }, { baseline: baselineId }] = await Promise.all([
    params,
    searchParams,
  ]);
  const details = await readExperimentDetails(experimentId, baselineId);
  if (!details) notFound();
  const {
    experiment,
    baseline,
    baselines,
    confirmations,
    testExperimentCount,
    questions,
    labels,
  } = details;
  const { model, split, status, error, note, copy, confirms, answered } =
    experiment;
  const isActive = status === 'queued' || status === 'running';
  // Counted in questions, over all repetitions.
  const expected = experiment.caseIds.length * experiment.repetitions;
  const scores = scoreExperiment(experiment, labels, DECISION_RUBRIC_THRESHOLD);
  const { total } = scores;
  return (
    <div className="min-w-0 space-y-5 px-4 pb-6 pt-4 md:px-0">
      {(isActive || copy?.status === 'pending') && <AutoRefresh />}
      <Link
        href={EXPERIMENTS_PATH}
        className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-primary"
      >
        <ArrowLeft className="size-4" aria-hidden="true" /> Experiments
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 space-y-3">
          <AdminPageHeader
            title={model}
            description={`${split} split · ${experiment.repetitions} ${experiment.repetitions === 1 ? 'repetition' : 'repetitions'} · started ${formatDate(experiment.createdAt)}`}
          />
          <div className="flex flex-wrap items-center gap-3">
            <ExperimentStatus status={status} />
            <LangSmithCopy experiment={experiment} />
            {confirms && (
              <Link
                href={`${EXPERIMENTS_PATH}/${confirms}`}
                className="text-sm text-primary hover:underline"
              >
                Confirms this dev experiment
              </Link>
            )}
            {confirmations.map(({ id, createdAt }) => (
              <Link
                key={id}
                href={`${EXPERIMENTS_PATH}/${id}`}
                className="text-sm text-primary hover:underline"
              >
                Repeated on test, {formatDate(createdAt)}
              </Link>
            ))}
          </div>
          {note && (
            <p className="max-w-prose whitespace-pre-wrap break-words text-sm text-muted-foreground">
              {note}
            </p>
          )}
        </div>
        <div className="flex flex-col items-start gap-2 sm:items-end">
          <div className="flex flex-wrap gap-2">
            <Link
              href={`${EXPERIMENTS_PATH}/new?from=${experimentId}`}
              className={buttonVariants({ variant: 'outline' })}
            >
              Use as a starting point
            </Link>
            {split === 'dev' && status === 'completed' && (
              <form action={confirmExperimentAction.bind(null, experimentId)}>
                <SubmitButton>Confirm on test</SubmitButton>
              </form>
            )}
          </div>
          {split === 'dev' && status === 'completed' && (
            <p className="max-w-xs text-xs text-muted-foreground sm:text-right">
              Experiments that have used the test split so far:{' '}
              {testExperimentCount}. The more there are, the less it proves.
            </p>
          )}
        </div>
      </div>
      {error && (
        <Card className="border-destructive/30">
          <CardContent className="flex items-start gap-3 p-5 text-sm">
            <TriangleAlert
              className="mt-0.5 size-4 shrink-0 text-destructive"
              aria-hidden="true"
            />
            <p className="break-words">{error}</p>
          </CardContent>
        </Card>
      )}
      {isActive ? (
        <Card>
          <CardContent className="space-y-3 p-5" aria-live="polite">
            <p className="text-sm font-medium tabular-nums">
              {expected
                ? `${answered} of ${expected} answers`
                : 'Waiting for a worker'}
            </p>
            <ProgressBar value={answered} max={expected} label="Answers" />
            <p className="text-xs text-muted-foreground">
              {formatUsd(experiment.costUsd)} of{' '}
              {formatUsd(experiment.budgetUsd)} spent. You can leave this page.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <MetricCard
            label="Problems found"
            value={
              scores.questions
                ? `${formatAverage(total.found)} of ${total.labeled}`
                : '—'
            }
            detail={formatRange(total.foundRange)}
            icon={<SearchCheck />}
          />
          <MetricCard
            label="False alarms"
            value={
              scores.questions
                ? `${formatAverage(total.falseAlarms)} of ${total.fine}`
                : '—'
            }
            detail={formatRange(total.falseAlarmsRange)}
            icon={<TriangleAlert />}
          />
          <MetricCard
            label="Answers"
            value={`${answered}/${expected}`}
            detail={
              total.unclear
                ? `${formatAverage(total.unclear)} checks per run left inconclusive`
                : undefined
            }
            icon={<ListChecks />}
          />
          <MetricCard
            label="Cost"
            value={formatUsd(experiment.costUsd)}
            detail={`Limit ${formatUsd(experiment.budgetUsd)}`}
            icon={<CircleDollarSign />}
          />
        </div>
      )}
      <ChangedWording experiment={experiment} />
      {!isActive && scores.questions > 0 && (
        <>
          <ExperimentComparison
            experiment={experiment}
            baseline={baseline}
            baselines={baselines}
            labels={labels}
          />
          {isDecisionRubricModel(model) && (
            <CutOffTable experiment={experiment} labels={labels} />
          )}
          <MisjudgedQuestions
            judgements={scores.judgements}
            questions={questions}
          />
          <p className="max-w-prose text-xs text-muted-foreground">
            A score means agreement with the current labels, which can be wrong
            themselves. LangSmith keeps the scores of the day it got the copy,
            so they can differ. Ranges show how much answers vary between runs,
            not how well a result carries over to other questions.
          </p>
        </>
      )}
    </div>
  );
}
