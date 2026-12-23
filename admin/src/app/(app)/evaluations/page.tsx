import Link from 'next/link';
import { AdminPageHeader } from '@admin/components/layout/AdminPageHeader';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@admin/components/ui/Card';
import { Button } from '@admin/components/ui/Button';
import {
  listArtifactEvaluations,
  readArtifactEvaluationCoverage,
  readArtifactEvaluationSettings,
  readEvaluationTitles,
  selectEvaluationResultsForMetrics,
  type IAdminArtifactEvaluation,
} from '@admin/data/artifact-evaluations';
import {
  backfillEvaluationsAction,
  saveEvaluationSettingsAction,
} from './actions';
import { EvaluationStatus } from './_components/EvaluationStatus';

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
  const filters = await searchParams;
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
  const latest = selectEvaluationResultsForMetrics(filtered);
  const summary = computeSummary(latest);
  const pageSize = 25;
  const eligiblePage = Number(filters.page) || 1;
  const page = Math.max(
    1,
    Math.min(eligiblePage, Math.ceil(filtered.length / pageSize) || 1),
  );
  const visible = filtered.slice((page - 1) * pageSize, page * pageSize);
  const titles = await readEvaluationTitles(visible);
  const modelTable = new Map<string, IAdminArtifactEvaluation[]>();
  const weeks = new Map<string, IAdminArtifactEvaluation[]>();
  const issueCounts = new Map<string, number>();
  latest.forEach((row) => {
    const model = row.result?.generationModel ?? 'Unknown';
    modelTable.set(model, [...(modelTable.get(model) ?? []), row]);
    const date = row.generationAt.slice(0, 10);
    weeks.set(date, [...(weeks.get(date) ?? []), row]);
    for (const failure of row.result?.gateFailures ?? [])
      issueCounts.set(
        failure.gateId,
        (issueCounts.get(failure.gateId) ?? 0) + 1,
      );
  });
  const pageLink = (next: number) => {
    const params = new URLSearchParams();
    for (const key of ['status', 'model', 'from', 'to'] as const)
      if (filters[key]) params.set(key, filters[key] ?? '');
    params.set('page', String(next));
    return `/evaluations?${params}`;
  };
  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Evaluations"
        description="Review diagram quiz quality and generation behavior after each generation finishes."
      />
      <Card>
        <CardHeader>
          <CardTitle>Evaluation settings</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <form
            action={saveEvaluationSettingsAction}
            className="flex flex-wrap items-end gap-4"
          >
            <label className="flex items-center gap-2 self-center text-sm">
              <input
                type="checkbox"
                name="enabled"
                defaultChecked={settings.enabled}
                className="size-4 accent-primary"
              />{' '}
              Enable automatic evaluations
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Evaluator model
              <select
                name="judgeModel"
                defaultValue={settings.judgeModel}
                className="rounded-md border border-border bg-background px-3 py-2"
              >
                <option value="langchain/raven-1:free">Raven-1 (free)</option>
                <option value="langchain/raven-1">Raven-1</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Daily request limit
              <input
                name="maxDailyRequests"
                type="number"
                min="3"
                max="10000"
                required
                defaultValue={settings.maxDailyRequests}
                className="w-32 rounded-md border border-border bg-background px-3 py-2"
              />
            </label>
            <label className="flex items-center gap-2 self-center text-sm">
              <input
                type="checkbox"
                name="extendTraceRetention"
                defaultChecked={settings.extendTraceRetention}
                className="size-4 accent-primary"
              />{' '}
              Extend evaluated trace retention
            </label>
            <Button type="submit">Save settings</Button>
          </form>
          <form
            action={backfillEvaluationsAction}
            className="flex flex-wrap items-center gap-3"
          >
            <Button
              type="submit"
              variant="outline"
              disabled={!settings.enabled}
            >
              Evaluate existing quizzes
            </Button>
            <span className="text-sm text-muted-foreground">
              Queues older quizzes with no evaluation. Each generation keeps its
              existing status.
            </span>
          </form>
          {filters.queued && /^\d+$/.test(filters.queued) ? (
            <p role="status" className="text-sm">
              Queued {filters.queued} evaluation requests.
            </p>
          ) : null}
        </CardContent>
      </Card>
      <form className="flex flex-wrap items-end gap-3" method="get">
        <label className="flex flex-col gap-1 text-sm">
          Result
          <select
            name="status"
            defaultValue={filters.status ?? ''}
            className="rounded-md border border-border bg-background px-3 py-2"
          >
            <option value="">All results</option>
            {[
              'queued',
              'running',
              'deferred',
              'completed',
              'partial',
              'failed',
              'skipped',
              'pass',
              'review',
              'blocker',
            ].map((status) => (
              <option key={status} value={status}>
                {status}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Generator model
          <select
            name="model"
            defaultValue={filters.model ?? ''}
            className="max-w-72 rounded-md border border-border bg-background px-3 py-2"
          >
            <option value="">All models</option>
            {models.map((model) => (
              <option key={model}>{model}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          From
          <input
            name="from"
            type="date"
            defaultValue={filters.from}
            className="rounded-md border border-border bg-background px-3 py-2"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          To
          <input
            name="to"
            type="date"
            defaultValue={filters.to}
            className="rounded-md border border-border bg-background px-3 py-2"
          />
        </label>
        <Button type="submit" variant="outline">
          Apply filters
        </Button>
        <Link
          href="/evaluations"
          className="px-2 py-2 text-sm text-muted-foreground"
        >
          Clear
        </Link>
      </form>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[
          {
            label: 'Stored quiz coverage',
            value: `${coverage.evaluated}/${coverage.eligible}`,
            detail: `${coverage.requested} requested · date/model filters only`,
          },
          {
            label: 'Gate pass rate',
            value: percent(summary.gatesPassed, summary.gateChecked),
            detail: `${summary.gatesPassed}/${summary.gateChecked} checked quizzes`,
          },
          {
            label: 'Key agreement',
            value: percent(summary.matches, summary.answers),
            detail: `${summary.matches}/${summary.answers} judged questions`,
          },
          {
            label: 'Needs review',
            value: summary.needsReview,
            detail: 'Review or blocker verdicts',
          },
        ].map((metric) => (
          <Card key={metric.label}>
            <CardContent className="space-y-1 pt-5">
              <p className="text-sm text-muted-foreground">{metric.label}</p>
              <p className="text-3xl font-semibold tabular-nums">
                {metric.value}
              </p>
              <p className="text-xs text-muted-foreground">{metric.detail}</p>
            </CardContent>
          </Card>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Quality by generator</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {[...modelTable].map(([model, group]) => {
              const metrics = computeSummary(group);
              return (
                <div key={model} className="space-y-1">
                  <div className="flex justify-between gap-3 text-sm">
                    <span className="truncate" title={model}>
                      {model}
                    </span>
                    <span className="shrink-0 tabular-nums">
                      {metrics.matches}/{metrics.answers}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-primary"
                      style={{
                        width:
                          percent(metrics.matches, metrics.answers) === '—'
                            ? '0%'
                            : percent(metrics.matches, metrics.answers),
                      }}
                    />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {group.length} requests · gate pass{' '}
                    {percent(metrics.gatesPassed, metrics.gateChecked)}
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
          <CardHeader>
            <CardTitle>Gate findings</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {[...issueCounts]
              .sort((a, b) => b[1] - a[1])
              .map(([name, count]) => (
                <div
                  key={name}
                  className="flex justify-between border-b border-border pb-2 text-sm last:border-0"
                >
                  <span>{name}</span>
                  <span className="tabular-nums">{count}</span>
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
        <CardHeader>
          <CardTitle>Recent quality trend</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {[...weeks]
            .sort((a, b) => b[0].localeCompare(a[0]))
            .slice(0, 14)
            .map(([day, group]) => {
              const m = computeSummary(group);
              return (
                <div
                  key={day}
                  className="grid grid-cols-[6rem_1fr_6rem] items-center gap-3 text-sm"
                >
                  <span>{day}</span>
                  <div className="h-2 rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-primary"
                      style={{
                        width: m.answers ? percent(m.matches, m.answers) : '0%',
                      }}
                    />
                  </div>
                  <span className="text-right tabular-nums">
                    {m.matches}/{m.answers}
                  </span>
                </div>
              );
            })}
          {!weeks.size && (
            <p className="text-sm text-muted-foreground">
              Quality trends appear after evaluating quizzes.
            </p>
          )}
        </CardContent>
      </Card>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-left text-sm">
          <thead className="bg-muted/50">
            <tr>
              {[
                'Quiz',
                'Generated',
                'Generator',
                'Generation',
                'Gates',
                'Key agreement',
                'Evaluation',
              ].map((title) => (
                <th key={title} className="px-4 py-3 font-medium" scope="col">
                  {title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => (
              <tr key={row.id} className="border-t border-border">
                <td className="px-4 py-3 max-w-72">
                  <Link
                    href={`/evaluations/${row.id}`}
                    className="font-medium text-primary hover:underline break-words"
                  >
                    {titles[`${row.userId}/${row.recordId}`] || row.recordId}
                  </Link>
                  {row.review && (
                    <p className="text-xs text-muted-foreground">
                      Reviewed · {row.review.verdict}
                    </p>
                  )}
                </td>
                <td className="px-4 py-3 whitespace-nowrap">
                  {row.generationAt.slice(0, 10)}
                </td>
                <td className="px-4 py-3">
                  {row.result?.generationModel ?? '—'}
                </td>
                <td className="px-4 py-3">{row.generationStatus}</td>
                <td className="px-4 py-3">
                  {row.result?.gatesChecked
                    ? row.result.gateFailures.some(
                        (failure) => failure.severity === 'blocker',
                      )
                      ? 'Blocked'
                      : 'Pass'
                    : '—'}
                </td>
                <td className="px-4 py-3 tabular-nums">
                  {row.result?.questions.length
                    ? `${row.result.questions.filter((question) => question.matches).length}/${row.result.questions.length}`
                    : '—'}
                </td>
                <td className="px-4 py-3">
                  <EvaluationStatus evaluation={row} />
                </td>
              </tr>
            ))}
            {!visible.length && (
              <tr>
                <td
                  colSpan={7}
                  className="px-4 py-8 text-center text-muted-foreground"
                >
                  No evaluations match these filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="flex justify-between items-center gap-3 text-sm text-muted-foreground">
        <span>
          {filtered.length} evaluations in selection · latest {rows.length}{' '}
          records loaded (max 500)
        </span>
        <div className="flex gap-3">
          {page > 1 && (
            <Link href={pageLink(page - 1)} className="text-primary">
              Previous
            </Link>
          )}
          {page * pageSize < filtered.length && (
            <Link href={pageLink(page + 1)} className="text-primary">
              Next
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
