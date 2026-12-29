import { ARTIFACT_EVALUATION_RUBRIC } from '@shared-types/artifact-evaluations';
import Link from 'next/link';
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  Award,
  BadgeCheck,
  CircleDollarSign,
  ClipboardCheck,
  ListChecks,
  Target,
  Timer,
  TriangleAlert,
  Filter,
  ChevronRight,
} from 'lucide-react';
import { AdminPageHeader } from '@admin/components/layout/AdminPageHeader';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from '@admin/components/ui/Card';
import { buttonVariants } from '@admin/components/ui/Button';
import { Input } from '@admin/components/ui/Input';
import { Label } from '@admin/components/ui/Label';
import { MetricCard } from '@admin/components/ui/MetricCard';
import { ProgressBar } from '@admin/components/ui/ProgressBar';
import { SelectField } from '@admin/components/ui/SelectField';
import { StatusBadge } from '@admin/components/ui/StatusBadge';
import { SubmitButton } from '@admin/components/ui/SubmitButton';
import {
  Table,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@admin/components/ui/Table';
import { EvaluationSettings } from './_components/EvaluationSettings';
import {
  listArtifactEvaluations,
  readArtifactEvaluationCoverage,
  readArtifactEvaluationSettings,
  readEvaluationTitles,
  selectEvaluationResultsForMetrics,
  type IAdminArtifactEvaluation,
} from '@admin/data/artifact-evaluations';
import { backfillEvaluationsAction } from './actions';
import { EvaluationStatus } from './_components/EvaluationStatus';
import {
  formatAverageCost,
  formatCost,
  formatDuration,
  formatMedianDuration,
  formatTokens,
} from './_components/generation-metrics';
import {
  countUsableQuestions,
  formatCostPerUsableQuestion,
  sumUsableQuestions,
} from './_components/usable-questions';

export const dynamic = 'force-dynamic';

interface IEvaluationsPageProps {
  searchParams: Promise<{
    status?: string;
    model?: string;
    from?: string;
    to?: string;
    page?: string;
    queued?: string;
  }>;
}

function percent(numerator: number, denominator: number): string {
  return denominator ? `${Math.round((100 * numerator) / denominator)}%` : '—';
}

function computeSummary(rows: IAdminArtifactEvaluation[]) {
  const completed = rows.filter(
    (row) => row.generationStatus === 'completed' && row.result,
  );
  const gateChecked = completed.filter((row) => row.result?.gatesChecked);
  const gatesPassed = gateChecked.filter(
    (row) =>
      !row.result?.gateFailures.some(
        (failure) => failure.severity === 'blocker',
      ),
  ).length;
  const answers = completed.flatMap((row) => row.result?.questions ?? []);
  return {
    gateChecked: gateChecked.length,
    gatesPassed,
    answers: answers.length,
    matches: answers.filter((answer) => answer.matches).length,
    needsReview: rows.filter(
      (row) =>
        row.result?.verdict === 'review' || row.result?.verdict === 'blocker',
    ).length,
  };
}

export default async function EvaluationsPage({
  searchParams,
}: IEvaluationsPageProps) {
  const query = await searchParams;
  const filters = {
    ...query,
    status: query.status === 'all' ? undefined : query.status || undefined,
    model: query.model === 'all' ? undefined : query.model || undefined,
  };
  const [rows, settings, coverage] = await Promise.all([
    listArtifactEvaluations(),
    readArtifactEvaluationSettings(),
    readArtifactEvaluationCoverage(filters),
  ]);
  const models = [
    ...new Set([
      ...coverage.models,
      ...rows
        .map((row) => row.result?.generationModel)
        .filter((model): model is string => Boolean(model)),
    ]),
  ].sort();
  const filtered = rows.filter(
    (row) =>
      (!filters.status ||
        row.status === filters.status ||
        row.result?.verdict === filters.status) &&
      (!filters.model || row.result?.generationModel === filters.model) &&
      (!filters.from || row.generationAt.slice(0, 10) >= filters.from) &&
      (!filters.to || row.generationAt.slice(0, 10) <= filters.to),
  );
  // A pending or unavailable re-evaluation should leave the last meaningful result visible.
  const latest = selectEvaluationResultsForMetrics(
    filtered.filter((row) => row.rubricVersion === ARTIFACT_EVALUATION_RUBRIC),
  );
  const summary = computeSummary(latest);
  const usable = sumUsableQuestions(latest);
  const pageSize = 25;
  const eligiblePage = Number(filters.page) || 1;
  const page = Math.max(
    1,
    Math.min(eligiblePage, Math.ceil(filtered.length / pageSize) || 1),
  );
  const visible = filtered.slice((page - 1) * pageSize, page * pageSize);
  const titles = await readEvaluationTitles(visible);
  const modelTable = new Map<string, IAdminArtifactEvaluation[]>();
  const days = new Map<string, IAdminArtifactEvaluation[]>();
  const issueCounts = new Map<string, { blocker: number; warning: number }>();
  latest.forEach((row) => {
    const model = row.result?.generationModel ?? 'Unknown';
    modelTable.set(model, [...(modelTable.get(model) ?? []), row]);
    const date = row.generationAt.slice(0, 10);
    days.set(date, [...(days.get(date) ?? []), row]);
    for (const failure of row.result?.gateFailures ?? []) {
      const counts = issueCounts.get(failure.gateId) ?? {
        blocker: 0,
        warning: 0,
      };
      counts[failure.severity]++;
      issueCounts.set(failure.gateId, counts);
    }
  });
  const pageLink = (next: number) => {
    const params = new URLSearchParams();
    for (const key of ['status', 'model', 'from', 'to'] as const)
      if (filters[key]) params.set(key, filters[key] ?? '');
    params.set('page', String(next));
    return `/evaluations?${params}`;
  };
  const statusOptions = [
    { value: 'all', label: 'All results' },
    { value: 'review', label: 'Needs review' },
    { value: 'blocker', label: 'Blocker' },
    { value: 'pass', label: 'Passed' },
    ...[
      'queued',
      'running',
      'deferred',
      'completed',
      'partial',
      'failed',
      'skipped',
    ].map((status) => ({
      value: status,
      label: status[0].toUpperCase() + status.slice(1),
    })),
  ];
  return (
    <div className="min-w-0 space-y-5 px-4 pb-6 pt-4 md:px-0">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <AdminPageHeader
          title="Evaluations"
          description="Monitor diagram quiz quality and review generation results."
        />
        <div className="flex flex-wrap gap-2">
          <Link
            href="/evaluations/golden-dataset"
            className={buttonVariants({ variant: 'outline' })}
          >
            <Award className="mr-2 size-4" aria-hidden="true" /> Golden dataset
          </Link>
          <form action={backfillEvaluationsAction}>
            <SubmitButton disabled={!settings.enabled}>
              <ArrowDownToLine className="mr-2 size-4" aria-hidden="true" />{' '}
              Evaluate existing quizzes
            </SubmitButton>
          </form>
        </div>
      </div>
      <EvaluationSettings key={JSON.stringify(settings)} settings={settings} />
      {filters.queued && /^\d+$/.test(filters.queued) && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-border bg-card p-3 text-sm"
        >
          <StatusBadge tone="success">Queued</StatusBadge> {filters.queued}{' '}
          evaluation requests added.
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          className="sm:col-span-2"
          label="Usable questions"
          value={percent(usable.usable, usable.requested)}
          detail={`${usable.usable} of ${usable.requested} requested questions pass the gates, key agreement, source grounding, answer uniqueness, distractor quality and visual balance · ${usable.inconclusive} inconclusive`}
          icon={<BadgeCheck />}
          progress={{ value: usable.usable, max: usable.requested }}
        />
        <MetricCard
          label="Cost per usable question"
          value={formatCostPerUsableQuestion(latest)}
          detail="Generation cost ÷ usable questions"
          icon={<CircleDollarSign />}
        />
        <MetricCard
          label="Median generation time"
          value={formatMedianDuration(latest.map((row) => row.result))}
          detail="Including retries and failed generations"
          icon={<Timer />}
        />
        <MetricCard
          label="Stored quiz coverage"
          value={`${coverage.evaluated}/${coverage.eligible}`}
          detail={`${coverage.requested} requested · date/model filters`}
          icon={<ClipboardCheck />}
          progress={{ value: coverage.evaluated, max: coverage.eligible }}
        />
        <MetricCard
          label="Gate pass rate"
          value={percent(summary.gatesPassed, summary.gateChecked)}
          detail={`${summary.gatesPassed}/${summary.gateChecked} checked quizzes`}
          icon={<ListChecks />}
          progress={{ value: summary.gatesPassed, max: summary.gateChecked }}
        />
        <MetricCard
          label="Key agreement"
          value={percent(summary.matches, summary.answers)}
          detail={`${summary.matches}/${summary.answers} judged questions`}
          icon={<Target />}
          progress={{ value: summary.matches, max: summary.answers }}
        />
        <MetricCard
          label="Needs review"
          value={summary.needsReview}
          detail="Review or blocker verdicts"
          icon={<TriangleAlert />}
        />
      </div>
      <Card className="overflow-hidden">
        <CardHeader className="gap-1 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="text-lg">Evaluation results</CardTitle>
              <CardDescription className="mt-1">
                {filtered.length}{' '}
                {filtered.length === 1 ? 'evaluation' : 'evaluations'} in
                selection
              </CardDescription>
            </div>
            {(filters.status ||
              filters.model ||
              filters.from ||
              filters.to) && (
              <Link
                href="/evaluations"
                className={buttonVariants({ variant: 'ghost', size: 'sm' })}
              >
                Clear filters
              </Link>
            )}
          </div>
          <form
            key={JSON.stringify([
              filters.status,
              filters.model,
              filters.from,
              filters.to,
            ])}
            className="grid gap-3 pt-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)_minmax(0,1fr)_minmax(0,1fr)_auto] xl:items-end"
            method="get"
          >
            <SelectField
              name="status"
              label="Result"
              defaultValue={filters.status ?? 'all'}
              options={statusOptions}
            />
            <SelectField
              name="model"
              label="Generator model"
              defaultValue={filters.model ?? 'all'}
              options={[
                { value: 'all', label: 'All models' },
                ...models.map((model) => ({ value: model, label: model })),
              ]}
            />
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="evaluations-from">From</Label>
              <Input
                id="evaluations-from"
                name="from"
                type="date"
                defaultValue={filters.from}
              />
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="evaluations-to">To</Label>
              <Input
                id="evaluations-to"
                name="to"
                type="date"
                defaultValue={filters.to}
              />
            </div>
            <SubmitButton variant="outline" className="w-full xl:w-auto">
              <Filter className="mr-2 size-4" aria-hidden="true" /> Apply
              filters
            </SubmitButton>
          </form>
        </CardHeader>
        <Table className="min-w-[880px]">
          <TableHeader>
            <tr>
              {[
                'Quiz',
                'Generator',
                'Generation',
                'Generation cost',
                'Usable',
                'Gates',
                'Key agreement',
                'Evaluation',
                '',
              ].map((title) => (
                <TableHead key={title}>
                  {title || <span className="sr-only">Details</span>}
                </TableHead>
              ))}
            </tr>
          </TableHeader>
          <tbody>
            {visible.map((row) => {
              const blocked = row.result?.gateFailures.some(
                (failure) => failure.severity === 'blocker',
              );
              const answers = row.result?.questions ?? [];
              const matches = answers.filter(
                (question) => question.matches,
              ).length;
              const tokens = formatTokens(row.result?.generationUsage);
              const usableQuestions = countUsableQuestions(row);
              const href = `/evaluations/${row.id}`;
              return (
                <TableRow key={row.id}>
                  <TableCell className="max-w-64 min-w-48">
                    <Link
                      href={href}
                      className="font-medium leading-snug text-foreground hover:text-primary hover:underline break-words"
                    >
                      {titles[`${row.userId}/${row.recordId}`] || row.recordId}
                    </Link>
                    <p className="mt-1 text-xs tabular-nums text-muted-foreground">
                      Generated {row.generationAt.slice(0, 10)}
                    </p>
                    {row.review && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        Reviewed · {row.review.verdict.replaceAll('_', ' ')}
                      </p>
                    )}
                  </TableCell>
                  <TableCell className="max-w-48 break-words text-xs text-muted-foreground">
                    {row.result?.generationModel ?? '—'}
                  </TableCell>
                  <TableCell>
                    <StatusBadge
                      tone={
                        row.generationStatus === 'completed'
                          ? 'success'
                          : 'danger'
                      }
                    >
                      {row.generationStatus === 'completed'
                        ? 'Completed'
                        : 'Failed'}
                    </StatusBadge>
                    {row.result?.generationDurationMs !== undefined && (
                      <p className="mt-1 text-xs tabular-nums text-muted-foreground">
                        {formatDuration(row.result.generationDurationMs)}
                      </p>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">
                    {formatCost(row.result?.generationUsage)}
                    {tokens && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        {tokens} tokens
                      </p>
                    )}
                  </TableCell>
                  <TableCell className="min-w-28 tabular-nums">
                    {usableQuestions ? (
                      <div className="space-y-1.5">
                        <span>
                          {usableQuestions.usable}/{usableQuestions.requested}
                        </span>
                        <ProgressBar
                          value={usableQuestions.usable}
                          max={usableQuestions.requested}
                          label="Usable questions"
                        />
                        {usableQuestions.inconclusive > 0 && (
                          <p className="whitespace-nowrap text-xs text-muted-foreground">
                            {usableQuestions.inconclusive} inconclusive
                          </p>
                        )}
                      </div>
                    ) : (
                      '—'
                    )}
                  </TableCell>
                  <TableCell>
                    {row.result?.gatesChecked ? (
                      <StatusBadge tone={blocked ? 'danger' : 'success'}>
                        {blocked ? 'Blocked' : 'Pass'}
                      </StatusBadge>
                    ) : (
                      '—'
                    )}
                  </TableCell>
                  <TableCell className="min-w-28 tabular-nums">
                    {answers.length ? (
                      <div className="space-y-1.5">
                        <span>
                          {matches}/{answers.length}
                        </span>
                        <ProgressBar
                          value={matches}
                          max={answers.length}
                          label="Key agreement"
                        />
                      </div>
                    ) : (
                      '—'
                    )}
                  </TableCell>
                  <TableCell>
                    <EvaluationStatus evaluation={row} />
                    {row.rubricVersion !== ARTIFACT_EVALUATION_RUBRIC && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        Earlier rubric
                      </p>
                    )}
                  </TableCell>
                  <TableCell>
                    <Link
                      href={href}
                      aria-label="Open evaluation"
                      className={buttonVariants({
                        variant: 'ghost',
                        size: 'icon',
                      })}
                    >
                      <ChevronRight className="size-4" aria-hidden="true" />
                    </Link>
                  </TableCell>
                </TableRow>
              );
            })}
            {!visible.length && (
              <tr>
                <TableCell colSpan={9} className="py-12 text-center">
                  <ClipboardCheck
                    className="mx-auto mb-2 size-6 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <p className="font-medium">No evaluations found</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Try changing the filters or evaluate existing quizzes.
                  </p>
                </TableCell>
              </tr>
            )}
          </tbody>
        </Table>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 px-5 py-3 text-xs text-muted-foreground">
          <span>
            {filtered.length
              ? `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, filtered.length)} of ${filtered.length}`
              : '0 results'}{' '}
            · {rows.length} records loaded (max 500)
          </span>
          <div className="flex items-center gap-2">
            {page > 1 && (
              <Link
                href={pageLink(page - 1)}
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
              >
                <ArrowLeft className="mr-1 size-3.5" /> Previous
              </Link>
            )}
            {page * pageSize < filtered.length && (
              <Link
                href={pageLink(page + 1)}
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
              >
                Next <ArrowRight className="ml-1 size-3.5" />
              </Link>
            )}
          </div>
        </div>
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="p-5 pb-3">
            <CardTitle className="text-lg">Quality by generator</CardTitle>
            <CardDescription>
              Share of requested questions that are usable. A failed generation
              counts as zero.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 px-5 pb-5">
            {[...modelTable].map(([model, group]) => {
              const metrics = computeSummary(group);
              const counts = sumUsableQuestions(group);
              const results = group.map((row) => row.result);
              return (
                <div key={model} className="space-y-2">
                  <div className="flex justify-between gap-3 text-sm">
                    <span className="min-w-0 break-words">{model}</span>
                    <span className="shrink-0 font-medium tabular-nums">
                      {percent(counts.usable, counts.requested)}
                    </span>
                  </div>
                  <ProgressBar
                    value={counts.usable}
                    max={counts.requested}
                    label={`${model} usable questions`}
                  />
                  <p className="text-xs text-muted-foreground">
                    {counts.usable}/{counts.requested} usable ·{' '}
                    {counts.inconclusive} inconclusive · {group.length}{' '}
                    {group.length === 1 ? 'generation' : 'generations'} · key
                    agreement {percent(metrics.matches, metrics.answers)} · gate
                    pass {percent(metrics.gatesPassed, metrics.gateChecked)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {formatCostPerUsableQuestion(group)} per usable question ·
                    average cost {formatAverageCost(results)} · median time{' '}
                    {formatMedianDuration(results)}
                  </p>
                </div>
              );
            })}
            {!modelTable.size && (
              <p className="text-sm text-muted-foreground">
                No evaluation results yet.
              </p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="p-5 pb-3">
            <CardTitle className="text-lg">Gate findings</CardTitle>
            <CardDescription>
              Warnings and blockers from deterministic checks
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 px-5 pb-5">
            {[...issueCounts]
              .sort(
                (a, b) =>
                  b[1].blocker - a[1].blocker || b[1].warning - a[1].warning,
              )
              .map(([name, counts]) => (
                <div
                  key={name}
                  className="flex items-center justify-between gap-3 border-b border-border/60 pb-2 text-sm last:border-0"
                >
                  <span className="break-words">
                    {name.replace(/([a-z])([A-Z])/g, '$1 $2')}
                  </span>
                  <div className="flex flex-wrap justify-end gap-1.5">
                    {counts.blocker > 0 && (
                      <StatusBadge tone="danger">
                        {counts.blocker} blockers
                      </StatusBadge>
                    )}
                    {counts.warning > 0 && (
                      <StatusBadge tone="warning">
                        {counts.warning} warnings
                      </StatusBadge>
                    )}
                  </div>
                </div>
              ))}
            {!issueCounts.size && (
              <p className="text-sm text-muted-foreground">
                No gate findings in this selection.
              </p>
            )}
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader className="p-5 pb-3">
          <CardTitle className="text-lg">Recent quality trend</CardTitle>
          <CardDescription>Key agreement by generation date</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 px-5 pb-5">
          {[...days]
            .sort((a, b) => b[0].localeCompare(a[0]))
            .slice(0, 14)
            .map(([day, group]) => {
              const m = computeSummary(group);
              return (
                <div
                  key={day}
                  className="grid grid-cols-[6rem_minmax(0,1fr)_4rem] items-center gap-3 text-sm"
                >
                  <span className="text-muted-foreground">{day}</span>
                  <ProgressBar
                    value={m.matches}
                    max={m.answers}
                    label={`${day} key agreement`}
                  />
                  <span className="text-right font-medium tabular-nums">
                    {m.matches}/{m.answers}
                  </span>
                </div>
              );
            })}
          {!days.size && (
            <p className="text-sm text-muted-foreground">
              Quality trends appear after evaluating quizzes.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
