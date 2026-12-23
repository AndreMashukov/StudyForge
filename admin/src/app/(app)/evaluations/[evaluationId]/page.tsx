import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { IArtifactEvaluationAnswer } from '@shared-types';
import { AdminPageHeader } from '@admin/components/layout/AdminPageHeader';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@admin/components/ui/Card';
import { Button } from '@admin/components/ui/Button';
import {
  readArtifactEvaluation,
  readArtifactEvaluationSettings,
  listArtifactEvaluationHistory,
} from '@admin/data/artifact-evaluations';
import {
  reevaluateAction,
  reviewEvaluationAction,
  reviewQuestionAction,
} from '../actions';
import { EvaluationStatus } from '../_components/EvaluationStatus';
import { DiagramPreview } from '../_components/DiagramPreview';

export const dynamic = 'force-dynamic';

interface IEvaluationPageProps {
  params: Promise<{ evaluationId: string }>;
  searchParams: Promise<{ tab?: string }>;
}

function Evidence({
  answer,
  traceUrl,
}: {
  answer: IArtifactEvaluationAnswer;
  traceUrl?: string;
}) {
  return (
    <div className="space-y-1 text-xs text-muted-foreground">
      <p>
        Confidence{' '}
        {answer.confidence === null
          ? '—'
          : `${Math.round(answer.confidence * 100)}%`}
      </p>
      {answer.evidence.length ? (
        <ul className="space-y-1">
          {answer.evidence.map((evidence, index) => (
            <li key={index}>
              {evidence.step.replaceAll('_', ' ')}
              {evidence.questionIndex !== undefined
                ? ` · question ${evidence.questionIndex + 1}`
                : ''}
              {evidence.runId && traceUrl && (
                <a
                  className="ml-1 text-primary underline"
                  href={traceUrl}
                  target="_blank"
                  rel="noreferrer"
                  title={evidence.runId}
                >
                  Trace evidence
                </a>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p>Evidence reference unavailable</p>
      )}
    </div>
  );
}
function Rubric({
  values,
  traceUrl,
}: {
  values: Record<string, IArtifactEvaluationAnswer>;
  traceUrl?: string;
}) {
  if (!Object.keys(values).length)
    return (
      <p className="text-sm text-muted-foreground">
        No judge results available.
      </p>
    );
  return (
    <div className="space-y-3">
      {Object.entries(values).map(([key, answer]) => (
        <div key={key} className="border-b border-border pb-3 last:border-0">
          <div className="flex justify-between gap-4 text-sm">
            <span className="font-medium capitalize">
              {key.replaceAll('_', ' ')}
            </span>
            <span className="capitalize">
              {answer.choice.replaceAll('_', ' ')}
            </span>
          </div>
          <Evidence answer={answer} traceUrl={traceUrl} />
        </div>
      ))}
    </div>
  );
}
function Field({
  label,
  value,
}: {
  label: string;
  value?: string | number | null;
}) {
  return (
    <div className="space-y-1">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words text-sm">{value ?? '—'}</dd>
    </div>
  );
}
function safeTraceUrl(value?: string): string | undefined {
  if (!value) return;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && url.hostname === 'smith.langchain.com')
      return url.href;
  } catch {
    return undefined;
  }
}

export default async function ArtifactEvaluationDetailPage({
  params,
  searchParams,
}: IEvaluationPageProps) {
  const { evaluationId } = await params;
  const [{ tab: selectedTab }, data, settings] = await Promise.all([
    searchParams,
    readArtifactEvaluation(evaluationId),
    readArtifactEvaluationSettings(),
  ]);
  if (!data) notFound();
  const { evaluation, quiz, quizChanged, quizMissing } = data;
  const result = evaluation.result;
  const traceUrl = safeTraceUrl(result?.traceUrl);
  const tabs = ['overview', 'questions', 'pipeline', 'history'];
  const tab =
    selectedTab && tabs.includes(selectedTab) ? selectedTab : 'overview';
  const canReevaluate =
    settings.enabled &&
    !quizMissing &&
    !['queued', 'running', 'deferred'].includes(evaluation.status);
  const history =
    tab === 'history'
      ? await listArtifactEvaluationHistory(
          evaluation.userId,
          evaluation.recordId,
        )
      : [];
  return (
    <div className="space-y-6">
      <Link
        href="/evaluations"
        className="text-sm text-primary hover:underline"
      >
        ← Evaluations
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <AdminPageHeader
          title={quiz?.title ?? 'Diagram quiz evaluation'}
          description={`Quiz ${evaluation.recordId}`}
        />
        <div className="flex items-center gap-3">
          <EvaluationStatus evaluation={evaluation} />
          <form action={reevaluateAction.bind(null, evaluationId)}>
            <Button type="submit" variant="outline" disabled={!canReevaluate}>
              Evaluate again
            </Button>
          </form>
        </div>
      </div>
      <nav
        aria-label="Evaluation details"
        className="flex flex-wrap gap-2 border-b border-border"
      >
        {tabs.map((item) => (
          <Link
            key={item}
            href={`/evaluations/${evaluationId}?tab=${item}`}
            className={`capitalize px-4 py-3 text-sm border-b-2 ${tab === item ? 'border-primary text-primary font-medium' : 'border-transparent text-muted-foreground'}`}
            aria-current={tab === item ? 'page' : undefined}
          >
            {item}
          </Link>
        ))}
      </nav>
      {quizMissing && (
        <p
          role="status"
          className="rounded-md border border-border bg-muted/50 p-3 text-sm"
        >
          The learner deleted this quiz. Its historical evaluation is still
          available.
        </p>
      )}
      {quizChanged && (
        <p
          role="status"
          className="rounded-md border border-border bg-muted/50 p-3 text-sm"
        >
          The stored quiz has changed since this evaluation. Evaluate again to
          inspect the current version.
        </p>
      )}
      {evaluation.lastError && (
        <p
          role="status"
          className="rounded-md border border-border bg-muted/50 p-3 text-sm"
        >
          {evaluation.lastError}
        </p>
      )}
      {tab === 'overview' && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[
              ['Generation outcome', evaluation.generationStatus],
              ['Questions', result?.questionCount ?? '—'],
              [
                'Key agreement',
                result?.questions.length
                  ? `${result.questions.filter((q) => q.matches).length}/${result.questions.length}`
                  : '—',
              ],
              [
                'Gate blockers',
                result?.gatesChecked
                  ? result.gateFailures.filter((f) => f.severity === 'blocker')
                      .length
                  : '—',
              ],
            ].map(([label, value]) => (
              <Card key={label}>
                <CardContent className="pt-5 space-y-1">
                  <p className="text-sm text-muted-foreground">{label}</p>
                  <p className="text-3xl font-semibold capitalize tabular-nums">
                    {value}
                  </p>
                </CardContent>
              </Card>
            ))}
          </div>
          <Card>
            <CardHeader>
              <CardTitle>Evaluation details</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <Field label="Generator" value={result?.generationModel} />
                <Field label="Agent model" value={result?.agentModel} />
                <Field label="Evaluator" value={evaluation.model} />
                <Field label="Rubric" value={evaluation.rubricVersion} />
                <Field
                  label="Generation date"
                  value={evaluation.generationAt}
                />
                <Field
                  label="Evaluation updated"
                  value={evaluation.updatedAt}
                />
                <Field label="Generation job" value={evaluation.jobId} />
                <Field label="Source status" value={result?.sourceStatus} />
                <Field label="Source fingerprint" value={result?.sourceHash} />
                <Field label="Input tokens" value={result?.inputTokens} />
                <Field
                  label="Generation duration"
                  value={
                    result?.generationDurationMs !== undefined
                      ? `${Math.round(result.generationDurationMs / 1000)}s`
                      : undefined
                  }
                />
                <Field label="Attempts" value={evaluation.attempts} />
              </dl>
              {result?.issues.length ? (
                <ul className="mt-4 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                  {result.issues.map((issue) => (
                    <li key={issue}>{issue}</li>
                  ))}
                </ul>
              ) : null}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Quality rubric</CardTitle>
            </CardHeader>
            <CardContent>
              <Rubric values={result?.quality ?? {}} traceUrl={traceUrl} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Human review</CardTitle>
            </CardHeader>
            <CardContent>
              {result ? (
                <form
                  className="space-y-3"
                  action={reviewEvaluationAction.bind(null, evaluationId)}
                >
                  <label className="flex flex-col gap-1 text-sm">
                    Disposition
                    <select
                      name="verdict"
                      defaultValue={
                        evaluation.review?.verdict ?? 'needs_review'
                      }
                      className="rounded-md border border-border bg-background p-2"
                    >
                      <option value="needs_review">Needs review</option>
                      <option value="confirmed">Confirm findings</option>
                      <option value="dismissed">Dismiss findings</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-sm">
                    Review note
                    <textarea
                      name="note"
                      maxLength={2000}
                      defaultValue={evaluation.review?.note ?? ''}
                      rows={3}
                      className="rounded-md border border-border bg-background p-2"
                    />
                  </label>
                  {evaluation.review && (
                    <p className="text-xs text-muted-foreground">
                      Reviewed {evaluation.review.reviewedAt}
                    </p>
                  )}
                  <Button type="submit">Save review</Button>
                </form>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Review becomes available after evaluation returns results.
                </p>
              )}
            </CardContent>
          </Card>
        </>
      )}
      {tab === 'questions' && (
        <div className="space-y-4">
          {result?.gateFailures
            .filter((failure) => !failure.path?.startsWith('questions['))
            .map((failure, index) => (
              <p
                key={index}
                className="rounded-md border border-border p-3 text-sm"
              >
                {failure.severity} · {failure.gateId} · {failure.path ?? 'Quiz'}
              </p>
            ))}
          {Array.from(
            { length: result?.questionCount ?? quiz?.questions.length ?? 0 },
            (_, index) => {
              const question = quizChanged ? undefined : quiz?.questions[index];
              const review = evaluation.questionReviews?.[String(index)];
              const judged = result?.questions.find(
                (entry) => entry.questionIndex === index,
              );
              const failures =
                result?.gateFailures.filter((failure) =>
                  failure.path?.startsWith(`questions[${index}]`),
                ) ?? [];
              return (
                <Card key={index}>
                  <CardHeader>
                    <CardTitle>Question {index + 1}</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {question && <p className="text-sm">{question.question}</p>}
                    <div className="flex flex-wrap gap-4 text-sm">
                      <span>
                        Stored key{' '}
                        <strong>
                          {judged?.storedAnswer ??
                            (question ? 'ABCD'[question.correctAnswer] : '—')}
                        </strong>
                      </span>
                      <span>
                        Independent answer{' '}
                        <strong>{judged?.answer.choice ?? '—'}</strong>
                      </span>
                      {judged && (
                        <span
                          className={
                            judged.matches
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-destructive'
                          }
                        >
                          {judged.matches ? 'Agrees' : 'Needs review'}
                        </span>
                      )}
                    </div>
                    {judged && (
                      <Evidence answer={judged.answer} traceUrl={traceUrl} />
                    )}
                    <ul className="space-y-1 text-sm">
                      {failures.map((failure, i) => (
                        <li key={i} className="text-muted-foreground">
                          {failure.severity} · {failure.gateId} · {failure.path}
                        </li>
                      ))}
                    </ul>
                    {question && (
                      <DiagramPreview
                        diagrams={question.diagrams}
                        storedAnswer={'ABCD'[question.correctAnswer] ?? '—'}
                        judgeAnswer={judged?.answer.choice}
                      />
                    )}
                    {review && (
                      <p className="text-xs text-muted-foreground">
                        Human review · {review.verdict.replaceAll('_', ' ')} ·{' '}
                        {review.reviewedAt.slice(0, 10)}
                      </p>
                    )}
                    {question && result && (
                      <form
                        action={reviewQuestionAction.bind(
                          null,
                          evaluationId,
                          index,
                        )}
                        className="grid gap-2 border-t border-border pt-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] sm:items-end"
                      >
                        <label className="flex flex-col gap-1 text-sm">
                          Human judgment
                          <select
                            name="verdict"
                            defaultValue={review?.verdict ?? 'key_correct'}
                            className="rounded-md border border-border bg-background p-2"
                          >
                            <option value="key_correct">
                              Stored key correct
                            </option>
                            <option value="key_incorrect">
                              Stored key incorrect
                            </option>
                            <option value="ambiguous">
                              Multiple correct options
                            </option>
                            <option value="insufficient">
                              Insufficient evidence
                            </option>
                          </select>
                        </label>
                        <label className="flex flex-col gap-1 text-sm">
                          Evidence or notes
                          <input
                            name="note"
                            defaultValue={review?.note ?? ''}
                            maxLength={2000}
                            className="rounded-md border border-border bg-background p-2"
                          />
                        </label>
                        <Button type="submit" variant="outline">
                          Save judgment
                        </Button>
                      </form>
                    )}
                  </CardContent>
                </Card>
              );
            },
          )}
          {!result?.questionCount && !quiz?.questions.length && (
            <p className="text-muted-foreground text-sm">
              No completed quiz questions available.
            </p>
          )}
        </div>
      )}
      {tab === 'pipeline' && (
        <Card>
          <CardHeader>
            <CardTitle>Generation trajectory</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <dl className="grid gap-4 sm:grid-cols-2">
              <Field label="Trace status" value={result?.traceStatus} />
              <Field
                label="LangSmith feedback"
                value={evaluation.feedbackStatus}
              />
              <Field label="Trace ID" value={result?.traceId} />
              <Field label="Generation job" value={evaluation.jobId} />
              <Field label="Source snapshot" value={result?.sourceStatus} />
            </dl>
            <div className="flex gap-4 text-sm">
              {traceUrl && (
                <a
                  href={traceUrl}
                  className="text-primary hover:underline"
                  target="_blank"
                  rel="noreferrer"
                >
                  Open LangSmith trace ↗
                </a>
              )}
              {evaluation.jobId && (
                <a
                  href={`https://console.cloud.google.com/logs/query;query=${encodeURIComponent(`jsonPayload.jobId="${evaluation.jobId}"`)}?project=study-forge-202604`}
                  className="text-primary hover:underline"
                  target="_blank"
                  rel="noreferrer"
                >
                  Open generation logs ↗
                </a>
              )}
            </div>
            {result?.trajectorySteps?.length ? (
              <div className="overflow-x-auto rounded-md border border-border">
                <table className="w-full text-left text-sm">
                  <thead className="bg-muted/50">
                    <tr>
                      {[
                        'Step',
                        'Status',
                        'Duration',
                        'Gate blockers / warnings',
                        'Critic',
                        'Outcome',
                      ].map((label) => (
                        <th key={label} className="px-3 py-2 font-medium">
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.trajectorySteps.map((step) => (
                      <tr key={step.runId} className="border-t border-border">
                        <td className="px-3 py-2 capitalize" title={step.runId}>
                          {step.name.replaceAll('_', ' ')}
                        </td>
                        <td className="px-3 py-2">{step.status}</td>
                        <td className="px-3 py-2 tabular-nums">
                          {step.durationMs !== undefined
                            ? `${(step.durationMs / 1000).toFixed(1)}s`
                            : '—'}
                        </td>
                        <td className="px-3 py-2 tabular-nums">
                          {step.gateBlockers !== undefined
                            ? `${step.gateBlockers} / ${step.gateWarnings ?? 0}`
                            : '—'}
                        </td>
                        <td className="px-3 py-2">
                          {step.criticVerdict ?? '—'}
                        </td>
                        <td className="px-3 py-2">{step.outcome ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
            <Rubric values={result?.trajectory ?? {}} traceUrl={traceUrl} />
          </CardContent>
        </Card>
      )}
      {tab === 'history' && (
        <Card>
          <CardHeader>
            <CardTitle>Evaluation history</CardTitle>
          </CardHeader>
          <CardContent className="divide-y divide-border">
            {history.map((row) => (
              <div
                key={row.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
              >
                <Link
                  href={`/evaluations/${row.id}`}
                  className="text-primary hover:underline"
                >
                  {row.createdAt.slice(0, 16).replace('T', ' ')} UTC ·{' '}
                  {row.model ?? 'Queued'}
                </Link>
                <EvaluationStatus evaluation={row} />
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
