import { ARTIFACT_EVALUATION_RUBRIC } from '@shared-types';
import Link from 'next/link';
import {
  ArrowLeft,
  BadgeCheck,
  CheckCircle2,
  ChevronRight,
  CircleDollarSign,
  ExternalLink,
  GitBranch,
  Hash,
  ListChecks,
  RefreshCw,
  Target,
  Timer,
  TriangleAlert,
} from 'lucide-react';
import { notFound } from 'next/navigation';
import type {
  ArtifactEvaluationUnclearReason,
  IArtifactEvaluationAnswer,
  IArtifactEvaluationFinding,
  IArtifactEvaluationResult,
} from '@shared-types';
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
import { LinkTabs } from '@admin/components/ui/LinkTabs';
import { MetricCard } from '@admin/components/ui/MetricCard';
import { SelectField } from '@admin/components/ui/SelectField';
import { StatusBadge, type StatusTone } from '@admin/components/ui/StatusBadge';
import { SubmitButton } from '@admin/components/ui/SubmitButton';
import {
  Table,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@admin/components/ui/Table';
import { Textarea } from '@admin/components/ui/Textarea';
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
import {
  describeCalls,
  describeTokens,
  formatCost,
  formatDuration,
  formatTokens,
  formatUsd,
} from '../_components/generation-metrics';
import {
  countUsableQuestions,
  describeInconclusiveCheck,
} from '../_components/usable-questions';

export const dynamic = 'force-dynamic';

interface IEvaluationPageProps {
  params: Promise<{ evaluationId: string }>;
  searchParams: Promise<{ tab?: string }>;
}

interface IEvidenceProps {
  answer: IArtifactEvaluationAnswer;
  traceUrl?: string;
}

function Evidence({ answer, traceUrl }: IEvidenceProps) {
  if (!answer.evidence.length)
    return (
      <p className="text-xs text-muted-foreground">
        {answer.choice === 'unclear'
          ? 'No reason was saved for this result'
          : 'Evidence reference unavailable'}
      </p>
    );
  return (
    <details className="text-xs text-muted-foreground">
      <summary className="w-fit cursor-pointer hover:text-foreground">
        {answer.evidence.length} evidence{' '}
        {answer.evidence.length === 1 ? 'reference' : 'references'}
      </summary>
      <ul className="mt-2 space-y-1 border-l border-border pl-3">
        {answer.evidence.map((evidence, index) => (
          <li key={index}>
            {evidence.step.replaceAll('_', ' ')}
            {evidence.questionIndex !== undefined
              ? ` · question ${evidence.questionIndex + 1}`
              : ''}
            {evidence.runId && traceUrl && (
              <a
                className="ml-2 text-primary hover:underline"
                href={traceUrl}
                target="_blank"
                rel="noreferrer"
                title={evidence.runId}
              >
                Trace evidence{' '}
                <ExternalLink className="inline size-3" aria-hidden="true" />
              </a>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

function confidence(answer: IArtifactEvaluationAnswer): string {
  return answer.confidence === null
    ? '—'
    : `${Math.round(answer.confidence * 100)}%`;
}

function verdictTone(choice: string): StatusTone {
  if (['pass', 'improved', 'appropriate'].includes(choice)) return 'success';
  if (['fail', 'premature_completion', 'unhandled_error'].includes(choice))
    return 'danger';
  if (['unclear', 'mixed'].includes(choice)) return 'warning';
  return 'neutral';
}

const RUBRIC_LABELS: Record<string, string> = {
  critic_quality: 'Critic misses',
  source_grounding: 'Source grounding',
  unique_answer: 'Answer uniqueness',
  visual_clues: 'Visual balance',
};

interface IFindingEvidenceProps {
  finding: IArtifactEvaluationFinding;
  evaluationId?: string;
}

function FindingEvidence({ finding, evaluationId }: IFindingEvidenceProps) {
  const question = finding.questionIndex + 1;
  return (
    <div className="min-w-0 space-y-2 rounded-lg border border-border/60 bg-muted/25 p-3">
      {evaluationId && (
        <Link
          className="font-medium text-primary hover:underline"
          href={`/evaluations/${evaluationId}?tab=questions#question-${question}`}
        >
          Question {question}
        </Link>
      )}
      <p className="break-words text-foreground">{finding.explanation}</p>
      <dl className="grid gap-2 sm:grid-cols-2">
        {finding.optionExcerpts.map(({ option, excerpt }) => (
          <div key={option} className="min-w-0 rounded-md bg-muted/60 p-2">
            <dt className="font-medium text-foreground">Option {option}</dt>
            <dd className="mt-1 whitespace-pre-wrap break-words font-mono">{excerpt}</dd>
          </div>
        ))}
      </dl>
      {[
        ['Question or hint', finding.questionExcerpt],
        ['Source excerpt', finding.sourceExcerpt],
        ['Effective instruction', finding.instructionExcerpt],
      ].map(([label, excerpt]) => excerpt && (
        <div key={label} className="space-y-1 border-l-2 border-border pl-2">
          <p className="font-medium text-foreground">{label}</p>
          <blockquote className="whitespace-pre-wrap break-words">{excerpt}</blockquote>
        </div>
      ))}
    </div>
  );
}

const EARLIER_RUBRICS: Record<string, string> = {
  'diagram-quiz-v1':
    'This run used an earlier rubric that could misidentify questions.',
  'diagram-quiz-v2':
    'This run predates the rubric with validated source and diagram excerpts.',
  'diagram-quiz-v3':
    'This run used an earlier rubric that could miss options that look the same and reject correct lesson quotes.',
  'diagram-quiz-v4':
    'This run used an earlier rubric that accepted options with only one visible difference or a cut-off label.',
  'diagram-quiz-v5':
    'This run used an earlier rubric that rejected most shortened quotes and never asked the reviewer again.',
};

const UNCLEAR_REASONS: Record<ArtifactEvaluationUnclearReason, string> = {
  quote_not_found:
    'The text the reviewer quoted could not be matched to the lesson, quiz or instructions.',
  evidence_missing: 'The reviewer did not give the evidence this check needs.',
  reviewer_unsure: 'The reviewer could not tell from the lesson and quiz.',
  contradiction: 'The reviewer gave conflicting answers about source support.',
  no_answer: 'The reviewer returned no usable answer.',
  context_missing: 'There was no lesson text or instructions to check against.',
};

interface IUnclearReasonsProps {
  entries: NonNullable<IArtifactEvaluationAnswer['unclearReasons']>;
  evaluationId: string;
}

function UnclearReasons({ entries, evaluationId }: IUnclearReasonsProps) {
  const reasons = [...new Set(entries.map(({ reason }) => reason))];
  return (
    <div className="space-y-3 text-xs text-muted-foreground">
      {reasons.map((reason) => (
        <div key={reason} className="space-y-1.5">
          <p>{UNCLEAR_REASONS[reason]}</p>
          <ul className="flex flex-wrap gap-x-3 gap-y-1.5">
            {entries
              .filter((entry) => entry.reason === reason)
              .map(({ questionIndex, quote }) => (
                <li
                  key={questionIndex}
                  className={quote ? 'min-w-0 basis-full space-y-1' : undefined}
                >
                  <Link
                    className="font-medium text-primary hover:underline"
                    href={`/evaluations/${evaluationId}?tab=questions#question-${questionIndex + 1}`}
                  >
                    Question {questionIndex + 1}
                  </Link>
                  {quote && (
                    <blockquote className="whitespace-pre-wrap break-words border-l-2 border-border pl-2">
                      {quote}
                    </blockquote>
                  )}
                </li>
              ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

interface IRubricProps {
  values: Record<string, IArtifactEvaluationAnswer>;
  /** Given for checks that are made on each question. */
  result?: IArtifactEvaluationResult;
  traceUrl?: string;
  evaluationId: string;
}

function Rubric({ values, result, traceUrl, evaluationId }: IRubricProps) {
  const entries = Object.entries(values);
  if (!entries.length)
    return (
      <p className="text-sm text-muted-foreground">
        No judge results available.
      </p>
    );
  return (
    <div className="divide-y divide-border/60">
      {entries.map(([key, answer]) => (
        <div key={key} className="space-y-2 py-3 first:pt-0 last:pb-0">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <p className="text-sm font-medium capitalize">
              {RUBRIC_LABELS[key] ?? key.replace(/_\d+$/, '').replaceAll('_', ' ')}
            </p>
            <div className="flex items-center gap-2">
              {answer.choice === 'unclear' ? (
                <StatusBadge tone="warning">
                  {describeInconclusiveCheck(key, result)}
                </StatusBadge>
              ) : (
                <StatusBadge tone={verdictTone(answer.choice)} className="capitalize">
                  {answer.choice.replaceAll('_', ' ')}
                </StatusBadge>
              )}
              {answer.confidence !== null && (
                <span className="text-xs tabular-nums text-muted-foreground">
                  {confidence(answer)} confidence
                </span>
              )}
            </div>
          </div>
          {!!answer.findings?.length && (
            <details className="text-xs text-muted-foreground">
              <summary className="w-fit cursor-pointer hover:text-foreground">
                {answer.findings.length} {answer.findings.length === 1 ? 'finding' : 'findings'}
              </summary>
              <div className="mt-2 space-y-2">
                {answer.findings.map((finding, index) => (
                  <FindingEvidence key={index} finding={finding} evaluationId={evaluationId} />
                ))}
              </div>
            </details>
          )}
          {!!answer.unclearReasons?.length && (
            <UnclearReasons entries={answer.unclearReasons} evaluationId={evaluationId} />
          )}
          {(answer.findings?.length
            ? answer.evidence.some(({ runId }) => runId)
            : answer.evidence.length > 0 ||
              (answer.choice !== 'pass' && !answer.unclearReasons?.length)) && (
            <Evidence answer={answer} traceUrl={traceUrl} />
          )}
        </div>
      ))}
    </div>
  );
}

interface IFieldProps {
  label: string;
  value?: string | number | null;
}

function Field({ label, value }: IFieldProps) {
  return (
    <div className="min-w-0 space-y-1">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words font-medium text-sm">{value ?? '—'}</dd>
    </div>
  );
}

function dateTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat('en-GB', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'UTC',
      }).format(date) + ' UTC';
}

function GateFindings({
  failures,
}: {
  failures: IArtifactEvaluationResult['gateFailures'];
}) {
  if (!failures.length) return null;
  const blockers = failures.filter(
    (failure) => failure.severity === 'blocker',
  ).length;
  return (
    <details
      className="rounded-xl border border-border/60 bg-muted/30 p-3"
      open={blockers > 0 || undefined}
    >
      <summary className="cursor-pointer text-sm font-medium">
        Gate findings{' '}
        <span className="ml-2 inline-flex flex-wrap gap-2 align-middle">
          {blockers > 0 && (
            <StatusBadge tone="danger">{blockers} blockers</StatusBadge>
          )}
          {failures.length > blockers && (
            <StatusBadge tone="warning">
              {failures.length - blockers} warnings
            </StatusBadge>
          )}
        </span>
      </summary>
      <ul className="mt-3 space-y-2">
        {failures.map((failure, index) => (
          <li key={index} className="flex flex-wrap items-center gap-2 text-xs">
            <StatusBadge
              tone={failure.severity === 'blocker' ? 'danger' : 'warning'}
            >
              {failure.severity}
            </StatusBadge>
            <span className="font-medium">{failure.gateId}</span>
            <span className="break-all text-muted-foreground">
              {failure.path ?? 'Quiz'}
            </span>
            {failure.message && <p className="basis-full break-words text-muted-foreground">{failure.message}</p>}
          </li>
        ))}
      </ul>
    </details>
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
  const usage = result?.generationUsage;
  const usable = countUsableQuestions(evaluation);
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
  const answers = result?.questions ?? [];
  const matches = answers.filter((question) => question.matches).length;
  const blockers =
    result?.gateFailures.filter((failure) => failure.severity === 'blocker')
      .length ?? 0;
  const warningCount =
    result?.gateFailures.filter((failure) => failure.severity === 'warning')
      .length ?? 0;
  const criticSteps = result?.trajectorySteps?.filter(({ name, durationMs }) => name === 'critic' && durationMs !== undefined) ?? [];
  const criticDurationMs = criticSteps.reduce((total, step) => total + (step.durationMs ?? 0), 0);
  const questionCount = result?.questionCount ?? quiz?.questions.length ?? 0;
  const qualityValues = Object.values(result?.quality ?? {});
  const qualityPassed = qualityValues.filter(
    (answer) => answer.choice === 'pass',
  ).length;
  return (
    <div className="min-w-0 space-y-5 px-4 pb-6 pt-4 md:px-0">
      <Link
        href="/evaluations"
        className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-primary"
      >
        <ArrowLeft className="size-4" aria-hidden="true" /> Evaluations
      </Link>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <EvaluationStatus evaluation={evaluation} />
          <span className="text-xs text-muted-foreground">
            {dateTime(evaluation.generationAt)}
          </span>
        </div>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1 basis-96">
            <AdminPageHeader
              title={quiz?.title ?? 'Diagram quiz evaluation'}
              description={`Quiz ${evaluation.recordId}`}
            />
          </div>
          <form action={reevaluateAction.bind(null, evaluationId)}>
            <SubmitButton variant="outline" disabled={!canReevaluate}>
              <RefreshCw className="mr-2 size-4" aria-hidden="true" /> Evaluate
              again
            </SubmitButton>
          </form>
        </div>
      </div>
      <LinkTabs
        label="Evaluation details"
        tabs={tabs.map((item) => ({
          href: `/evaluations/${evaluationId}?tab=${item}`,
          label:
            item === 'questions'
              ? `Questions (${questionCount})`
              : item[0].toUpperCase() + item.slice(1),
          active: tab === item,
        }))}
      />
      {evaluation.rubricVersion !== ARTIFACT_EVALUATION_RUBRIC && (
        <p
          role="status"
          className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm"
        >
          {EARLIER_RUBRICS[evaluation.rubricVersion] ??
            'This run used a different rubric.'}{' '}
          Current dashboard metrics use the latest rubric.
        </p>
      )}
      {quizMissing && (
        <p
          role="status"
          className="flex items-center gap-2 rounded-xl border border-border bg-card p-3 text-sm"
        >
          <TriangleAlert
            className="size-4 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />{' '}
          The learner deleted this quiz. Its historical evaluation is still
          available.
        </p>
      )}
      {quizChanged && (
        <p
          role="status"
          className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm"
        >
          <TriangleAlert
            className="size-4 shrink-0 text-amber-700 dark:text-amber-400"
            aria-hidden="true"
          />{' '}
          The stored quiz has changed since this evaluation. Evaluate again to
          inspect the current version.
        </p>
      )}
      {evaluation.lastError && (
        <p
          role="status"
          className="flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm"
        >
          <TriangleAlert
            className="size-4 shrink-0 text-destructive"
            aria-hidden="true"
          />{' '}
          {evaluation.lastError}
        </p>
      )}
      {tab === 'overview' && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <MetricCard
              label="Generation outcome"
              value={
                <span className="capitalize">
                  {evaluation.generationStatus}
                </span>
              }
              icon={<GitBranch />}
            />
            <MetricCard
              label="Usable questions"
              value={usable ? `${usable.usable}/${usable.requested}` : '—'}
              detail={
                usable
                  ? `${usable.inconclusive} inconclusive · ${usable.failed} failed`
                  : evaluation.rubricVersion === ARTIFACT_EVALUATION_RUBRIC
                    ? 'No questions checked'
                    : 'Measured with the current rubric only'
              }
              icon={<BadgeCheck />}
              progress={
                usable && { value: usable.usable, max: usable.requested }
              }
            />
            <MetricCard
              label="Key agreement"
              value={answers.length ? `${matches}/${answers.length}` : '—'}
              detail={`${answers.length - matches} mismatches`}
              icon={<Target />}
              progress={{ value: matches, max: answers.length }}
            />
            <MetricCard
              label="Gate blockers"
              value={result?.gatesChecked ? blockers : '—'}
              detail={
                result?.gatesChecked
                  ? `${warningCount} warnings`
                  : 'Gates not checked'
              }
              icon={<ListChecks />}
            />
          </div>
          <div className="grid gap-3 lg:grid-cols-3">
            <MetricCard
              label="Generation time"
              value={formatDuration(result?.generationDurationMs)}
              detail={
                result?.generationDurationMs === undefined
                  ? 'Not recorded'
                  : result.traceStatus === 'available'
                    ? 'From the generation trace'
                    : 'From the quiz record, including time in the queue'
              }
              icon={<Timer />}
            />
            <MetricCard
              label="Generation tokens"
              value={formatTokens(usage) ?? '—'}
              detail={describeTokens(usage)}
              icon={<Hash />}
            />
            <MetricCard
              label="Generation cost"
              value={formatCost(usage)}
              detail={describeCalls(usage)}
              icon={<CircleDollarSign />}
            />
          </div>
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
            <Card>
              <CardHeader className="p-5 pb-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="text-lg">Quality rubric</CardTitle>
                  {qualityValues.length > 0 && (
                    <StatusBadge
                      tone={
                        qualityPassed === qualityValues.length
                          ? 'success'
                          : 'warning'
                      }
                    >
                      {qualityPassed}/{qualityValues.length} passed
                    </StatusBadge>
                  )}
                </div>
                <CardDescription>
                  Independent assessment of the final quiz.
                </CardDescription>
              </CardHeader>
              <CardContent className="px-5 pb-5">
                <Rubric values={result?.quality ?? {}} result={result} traceUrl={traceUrl} evaluationId={evaluationId} />
              </CardContent>
            </Card>
            <div className="min-w-0 space-y-4">
              <Card>
                <CardHeader className="p-5 pb-3">
                  <CardTitle className="text-lg">Question review</CardTitle>
                  <CardDescription>
                    {answers.length
                      ? `${answers.length - matches} of ${answers.length} judged answers disagree with the stored key.`
                      : 'No judged answers available yet.'}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 px-5 pb-5">
                  {answers
                    .filter((question) => !question.matches)
                    .map((question) => (
                      <Link
                        key={question.questionIndex}
                        href={`/evaluations/${evaluationId}?tab=questions#question-${question.questionIndex + 1}`}
                        className="flex items-center justify-between gap-3 rounded-xl border border-border/60 p-3 text-sm hover:bg-muted"
                      >
                        <div>
                          <p className="font-medium">
                            Question {question.questionIndex + 1}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            Stored {question.storedAnswer} · Judge{' '}
                            {question.answer.choice}
                          </p>
                        </div>
                        <ChevronRight
                          className="size-4 text-muted-foreground"
                          aria-hidden="true"
                        />
                      </Link>
                    ))}
                  <Link
                    href={`/evaluations/${evaluationId}?tab=questions`}
                    className={buttonVariants({
                      variant: 'outline',
                      size: 'sm',
                      className: 'w-full',
                    })}
                  >
                    Inspect all questions{' '}
                    <ChevronRight className="ml-1 size-4" aria-hidden="true" />
                  </Link>
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="p-5 pb-4">
                  <CardTitle className="text-lg">Human review</CardTitle>
                  <CardDescription>
                    Record your assessment of the findings.
                  </CardDescription>
                </CardHeader>
                <CardContent className="px-5 pb-5">
                  {result ? (
                    <form
                      className="space-y-4"
                      action={reviewEvaluationAction.bind(null, evaluationId)}
                    >
                      <SelectField
                        name="verdict"
                        label="Disposition"
                        defaultValue={
                          evaluation.review?.verdict ?? 'needs_review'
                        }
                        options={[
                          { value: 'needs_review', label: 'Needs review' },
                          { value: 'confirmed', label: 'Confirm findings' },
                          { value: 'dismissed', label: 'Dismiss findings' },
                        ]}
                      />
                      <Textarea
                        label="Review note"
                        name="note"
                        maxLength={2000}
                        defaultValue={evaluation.review?.note ?? ''}
                        rows={3}
                        placeholder="Add your observations…"
                      />
                      {evaluation.review && (
                        <p className="text-xs text-muted-foreground">
                          Reviewed {dateTime(evaluation.review.reviewedAt)}
                        </p>
                      )}
                      <SubmitButton className="w-full">
                        Save review
                      </SubmitButton>
                    </form>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      Review becomes available after evaluation returns results.
                    </p>
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
          <Card>
            <CardHeader className="p-5 pb-3">
              <CardTitle className="text-lg">Evaluation details</CardTitle>
              <CardDescription>
                Generation, evaluator, and source metadata
              </CardDescription>
            </CardHeader>
            <CardContent className="px-5 pb-5">
              <dl className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                <Field label="Generator" value={result?.generationModel} />
                <Field label="Agent model" value={result?.agentModel} />
                <Field label="Blind answer judge" value={evaluation.model} />
                {(result?.rubricModel || evaluation.rubricModel) && (
                  <Field
                    label="Rubric reviewer"
                    value={result?.rubricModel ?? evaluation.rubricModel}
                  />
                )}
                {evaluation.rubricModel &&
                  result?.rubricModel &&
                  evaluation.rubricModel !== result.rubricModel && (
                    <Field
                      label="Requested rubric model"
                      value={evaluation.rubricModel}
                    />
                  )}
                <Field label="Rubric" value={evaluation.rubricVersion} />
                <Field
                  label="Generation date"
                  value={dateTime(evaluation.generationAt)}
                />
                <Field
                  label="Evaluation updated"
                  value={dateTime(evaluation.updatedAt)}
                />
                <Field label="Generation job" value={evaluation.jobId} />
                <Field label="Source status" value={result?.sourceStatus} />
                <Field label="Source fingerprint" value={result?.sourceHash} />
                <Field
                  label="Evaluator tokens"
                  value={
                    result &&
                    `${result.inputTokens.toLocaleString()} in${result.evaluatorOutputTokens === undefined ? '' : ` · ${result.evaluatorOutputTokens.toLocaleString()} out`}`
                  }
                />
                <Field
                  label="Evaluator cost"
                  value={formatUsd(result?.evaluatorCostUsd)}
                />
                {criticSteps.length > 0 && (
                  <>
                    <Field label="Critic time" value={`${(criticDurationMs / 1000).toFixed(1)}s`} />
                    <Field label="Critic rounds" value={criticSteps.length} />
                  </>
                )}
                <Field label="Evaluation attempts" value={evaluation.attempts} />
              </dl>
              {!!result?.issues.length && (
                <ul className="mt-4 list-disc space-y-1 border-t border-border/60 pt-4 pl-5 text-sm text-muted-foreground">
                  {result.issues.map((issue) => (
                    <li key={issue}>{issue}</li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </>
      )}
      {tab === 'questions' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <StatusBadge tone="success">{matches} agree</StatusBadge>
            <StatusBadge
              tone={answers.length > matches ? 'warning' : 'neutral'}
            >
              {answers.length - matches} need review
            </StatusBadge>
            {questionCount > answers.length && (
              <StatusBadge>
                {questionCount - answers.length} unjudged
              </StatusBadge>
            )}
            <nav
              aria-label="Jump to question"
              className="flex flex-wrap items-center gap-1 sm:ml-auto"
            >
              {Array.from({ length: questionCount }, (_, index) => {
                const mismatch = answers.some(
                  (answer) => answer.questionIndex === index && !answer.matches,
                );
                return (
                  <a
                    key={index}
                    href={`#question-${index + 1}`}
                    className={buttonVariants({
                      variant: 'outline',
                      size: 'sm',
                      className: mismatch
                        ? 'min-w-9 px-2 border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400'
                        : 'min-w-9 px-2',
                    })}
                    aria-label={`Question ${index + 1}${mismatch ? ', needs review' : ''}`}
                  >
                    {index + 1}
                  </a>
                );
              })}
            </nav>
          </div>
          <GateFindings
            failures={
              result?.gateFailures.filter(
                (failure) => !failure.path?.startsWith('questions['),
              ) ?? []
            }
          />
          {Array.from({ length: questionCount }, (_, index) => {
            const question = quizChanged ? undefined : quiz?.questions[index];
            const review = evaluation.questionReviews?.[String(index)];
            const judged = answers.find(
              (entry) => entry.questionIndex === index,
            );
            const sourceAssessment = result?.sourceAssessments?.find(({ questionIndex }) => questionIndex === index);
            const sourceIssue = result?.quality.source_grounding?.unclearReasons?.find(({ questionIndex }) => questionIndex === index);
            const findings = Object.entries(result?.quality ?? {}).flatMap(([criterion, answer]) =>
              (answer.findings ?? []).filter(({ questionIndex }) => questionIndex === index).map((finding) => ({ criterion, finding })),
            );
            const failures =
              result?.gateFailures.filter((failure) =>
                failure.path?.startsWith(`questions[${index}]`),
              ) ?? [];
            return (
              <Card
                key={index}
                id={`question-${index + 1}`}
                className="scroll-mt-4"
              >
                <CardHeader className="gap-2 p-5 pb-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle className="text-lg">
                      Question {index + 1}
                    </CardTitle>
                    <div className="flex flex-wrap gap-2">
                      {judged && (
                        <StatusBadge
                          tone={judged.matches ? 'success' : 'warning'}
                        >
                          {judged.matches ? 'Agrees' : 'Needs review'}
                        </StatusBadge>
                      )}
                      {review && (
                        <StatusBadge tone="info">Reviewed</StatusBadge>
                      )}
                    </div>
                  </div>
                  {question && (
                    <p className="text-sm font-medium leading-relaxed">
                      {question.question}
                    </p>
                  )}
                </CardHeader>
                <CardContent className="space-y-4 px-5 pb-5">
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    <div className="rounded-xl border border-border/60 bg-muted/30 p-3">
                      <p className="text-xs text-muted-foreground">
                        Stored key
                      </p>
                      <p className="mt-1 text-xl font-semibold">
                        {judged?.storedAnswer ??
                          (question ? 'ABCD'[question.correctAnswer] : '—')}
                      </p>
                    </div>
                    <div className="rounded-xl border border-border/60 bg-muted/30 p-3">
                      <p className="text-xs text-muted-foreground">
                        Independent answer
                      </p>
                      <p className="mt-1 text-xl font-semibold capitalize">
                        {judged?.answer.choice.replaceAll('_', ' ') ?? '—'}
                      </p>
                    </div>
                    <div className="col-span-2 rounded-xl border border-border/60 bg-muted/30 p-3 sm:col-span-1">
                      <p className="text-xs text-muted-foreground">
                        Judge confidence
                      </p>
                      <p className="mt-1 text-xl font-semibold tabular-nums">
                        {judged ? confidence(judged.answer) : '—'}
                      </p>
                    </div>
                  </div>
                  {judged && (
                    <Evidence answer={judged.answer} traceUrl={traceUrl} />
                  )}
                  {sourceAssessment && (
                    <div className="space-y-2 rounded-lg border border-border/60 p-3 text-sm">
                      <p className="font-medium">
                        Source support · {sourceAssessment.support === 'unclear' ? 'inconclusive' : sourceAssessment.support}
                      </p>
                      {sourceIssue && (
                        <p className="text-muted-foreground">{UNCLEAR_REASONS[sourceIssue.reason]}</p>
                      )}
                      {sourceIssue?.quote && (
                        <blockquote className="whitespace-pre-wrap break-words border-l-2 border-border pl-2 text-muted-foreground">{sourceIssue.quote}</blockquote>
                      )}
                      {sourceAssessment.sourceExcerpt && (
                        <blockquote className="break-words text-muted-foreground">{sourceAssessment.sourceExcerpt}</blockquote>
                      )}
                      {sourceAssessment.explanation && <p>{sourceAssessment.explanation}</p>}
                    </div>
                  )}
                  {findings.map(({ criterion, finding }, index) => (
                    <div key={index} className="space-y-2 text-xs text-muted-foreground">
                      <p className="font-medium capitalize">{RUBRIC_LABELS[criterion] ?? criterion.replaceAll('_', ' ')}</p>
                      <FindingEvidence finding={finding} />
                    </div>
                  ))}
                  <GateFindings failures={failures} />
                  {question && (
                    <DiagramPreview
                      diagrams={question.diagrams}
                      storedAnswer={'ABCD'[question.correctAnswer] ?? '—'}
                      judgeAnswer={judged?.answer.choice}
                    />
                  )}
                  {review && (
                    <p className="flex items-center gap-2 text-xs text-muted-foreground">
                      <CheckCircle2 className="size-4 text-primary" /> Human
                      review · {review.verdict.replaceAll('_', ' ')} ·{' '}
                      {dateTime(review.reviewedAt)}
                    </p>
                  )}
                  {question && result && (
                    <form
                      action={reviewQuestionAction.bind(
                        null,
                        evaluationId,
                        index,
                      )}
                      className="grid gap-3 border-t border-border/60 pt-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto] sm:items-end"
                    >
                      <SelectField
                        name="verdict"
                        label="Human judgment"
                        defaultValue={review?.verdict ?? 'key_correct'}
                        options={[
                          { value: 'key_correct', label: 'Stored key correct' },
                          {
                            value: 'key_incorrect',
                            label: 'Stored key incorrect',
                          },
                          {
                            value: 'ambiguous',
                            label: 'Multiple correct options',
                          },
                          {
                            value: 'insufficient',
                            label: 'Insufficient evidence',
                          },
                        ]}
                      />
                      <div className="min-w-0 space-y-1.5">
                        <Label htmlFor={`question-note-${index}`}>
                          Evidence or notes
                        </Label>
                        <Input
                          id={`question-note-${index}`}
                          name="note"
                          defaultValue={review?.note ?? ''}
                          maxLength={2000}
                          placeholder="Add evidence or notes…"
                        />
                      </div>
                      <SubmitButton variant="outline">
                        Save judgment
                      </SubmitButton>
                    </form>
                  )}
                </CardContent>
              </Card>
            );
          })}
          {!questionCount && (
            <Card>
              <CardContent className="p-6 text-center text-sm text-muted-foreground">
                No completed quiz questions available.
              </CardContent>
            </Card>
          )}
        </div>
      )}
      {tab === 'pipeline' && (
        <div className="space-y-4">
          <Card>
            <CardHeader className="p-5 pb-3">
              <CardTitle className="text-lg">Generation trajectory</CardTitle>
              <CardDescription>
                Trace availability, source snapshot, and feedback delivery
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 px-5 pb-5">
              <dl className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                <Field label="Trace status" value={result?.traceStatus} />
                <Field
                  label="LangSmith feedback"
                  value={evaluation.feedbackStatus}
                />
                <Field label="Source snapshot" value={result?.sourceStatus} />
                <Field label="Trace ID" value={result?.traceId} />
                <Field label="Generation job" value={evaluation.jobId} />
              </dl>
              <div className="flex flex-wrap gap-2">
                {traceUrl && (
                  <a
                    href={traceUrl}
                    className={buttonVariants({
                      variant: 'outline',
                      size: 'sm',
                    })}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open LangSmith trace{' '}
                    <ExternalLink
                      className="ml-2 size-3.5"
                      aria-hidden="true"
                    />
                  </a>
                )}
                {evaluation.jobId && (
                  <a
                    href={`https://console.cloud.google.com/logs/query;query=${encodeURIComponent(`jsonPayload.jobId="${evaluation.jobId}"`)}?project=study-forge-202604`}
                    className={buttonVariants({
                      variant: 'outline',
                      size: 'sm',
                    })}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open generation logs{' '}
                    <ExternalLink
                      className="ml-2 size-3.5"
                      aria-hidden="true"
                    />
                  </a>
                )}
              </div>
            </CardContent>
          </Card>
          <Card className="overflow-hidden">
            <CardHeader className="p-5 pb-4">
              <CardTitle className="text-lg">Pipeline steps</CardTitle>
              <CardDescription>
                Chronological execution of the generation graph
              </CardDescription>
            </CardHeader>
            {result?.trajectorySteps?.length ? (
              <Table className="min-w-[700px]">
                <TableHeader>
                  <tr>
                    {[
                      'Step',
                      'Status',
                      'Duration',
                      'Gate blockers / warnings',
                      'Critic',
                      'Outcome',
                    ].map((label) => (
                      <TableHead key={label}>{label}</TableHead>
                    ))}
                  </tr>
                </TableHeader>
                <tbody>
                  {result.trajectorySteps.map((step) => (
                    <TableRow key={step.runId}>
                      <TableCell
                        className="font-medium capitalize"
                        title={step.runId}
                      >
                        {step.name.replaceAll('_', ' ')}
                      </TableCell>
                      <TableCell>
                        <StatusBadge
                          tone={
                            step.status === 'completed'
                              ? 'success'
                              : step.status === 'error'
                                ? 'danger'
                                : 'neutral'
                          }
                          className="capitalize"
                        >
                          {step.status}
                        </StatusBadge>
                      </TableCell>
                      <TableCell className="tabular-nums">
                        {step.durationMs !== undefined
                          ? `${(step.durationMs / 1000).toFixed(1)}s`
                          : '—'}
                      </TableCell>
                      <TableCell className="tabular-nums">
                        {step.gateBlockers !== undefined
                          ? `${step.gateBlockers} / ${step.gateWarnings ?? 0}`
                          : '—'}
                      </TableCell>
                      <TableCell>{step.criticVerdict ?? '—'}</TableCell>
                      <TableCell>{step.outcome ?? '—'}</TableCell>
                    </TableRow>
                  ))}
                </tbody>
              </Table>
            ) : (
              <CardContent className="px-5 pb-5 text-sm text-muted-foreground">
                No trajectory steps available.
              </CardContent>
            )}
          </Card>
          <Card>
            <CardHeader className="p-5 pb-4">
              <CardTitle className="text-lg">Trajectory rubric</CardTitle>
            </CardHeader>
            <CardContent className="px-5 pb-5">
              <Rubric values={result?.trajectory ?? {}} traceUrl={traceUrl} evaluationId={evaluationId} />
            </CardContent>
          </Card>
        </div>
      )}
      {tab === 'history' && (
        <Card className="overflow-hidden">
          <CardHeader className="p-5 pb-4">
            <CardTitle className="text-lg">Evaluation history</CardTitle>
            <CardDescription>
              {history.length} evaluation{' '}
              {history.length === 1 ? 'attempt' : 'attempts'} for this quiz
            </CardDescription>
          </CardHeader>
          <Table>
            <TableHeader>
              <tr>
                <TableHead>Evaluation created</TableHead>
                <TableHead>Model</TableHead>
                <TableHead>Result</TableHead>
                <TableHead>
                  <span className="sr-only">Details</span>
                </TableHead>
              </tr>
            </TableHeader>
            <tbody>
              {history.map((row) => (
                <TableRow key={row.id}>
                  <TableCell>
                    <Link
                      href={`/evaluations/${row.id}`}
                      className="font-medium hover:text-primary hover:underline"
                    >
                      {dateTime(row.createdAt)}
                    </Link>
                    {row.id === evaluationId && (
                      <p className="text-xs text-muted-foreground">
                        Current evaluation
                      </p>
                    )}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {row.model ?? 'Queued'}
                  </TableCell>
                  <TableCell>
                    <EvaluationStatus evaluation={row} />
                  </TableCell>
                  <TableCell>
                    <Link
                      href={`/evaluations/${row.id}`}
                      className={buttonVariants({
                        variant: 'ghost',
                        size: 'icon',
                      })}
                      aria-label="Open evaluation"
                    >
                      <ChevronRight className="size-4" aria-hidden="true" />
                    </Link>
                  </TableCell>
                </TableRow>
              ))}
            </tbody>
          </Table>
        </Card>
      )}
    </div>
  );
}
