import Link from 'next/link';
import { ArrowLeft, ClipboardCheck } from 'lucide-react';
import {
  ARTIFACT_GOLDEN_CHECKS,
  ARTIFACT_GOLDEN_DATASET,
  type ArtifactGoldenCheck,
} from '@shared-types/artifact-golden-cases';
import { AdminPageHeader } from '@admin/components/layout/AdminPageHeader';
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@admin/components/ui/Card';
import { buttonVariants } from '@admin/components/ui/Button';
import { ProgressBar } from '@admin/components/ui/ProgressBar';
import { StatusBadge } from '@admin/components/ui/StatusBadge';
import {
  Table,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@admin/components/ui/Table';
import {
  listGoldenCases,
  listUnlabeledQuestions,
  type IGoldenCaseSummary,
} from '@admin/data/artifact-golden-cases';
import { describeRubricCheck } from '../_components/rubric-labels';
import { GoldenDatasetTabs } from './_components/GoldenDatasetTabs';

export const dynamic = 'force-dynamic';

/** How many questions with a problem, and how many without, make a check worth measuring. */
const GOAL = 30;

const PROBLEMS: Record<ArtifactGoldenCheck, string> = {
  source_grounding: 'The stored key is not a right option',
  unique_answer: 'No option is right, or several are',
  distractor_quality: 'A wrong option is too easy to rule out',
  visual_clues: 'An option stands out by its looks',
  instruction_adherence: 'The question goes against the instructions',
  hint_quality: 'The hint gives the answer away or misleads',
  pedagogical_quality: 'The question is unclear or tests no meaningful concept',
};

interface IGoldenCaseProps {
  goldenCase: IGoldenCaseSummary;
}

/** Without an answer about the right options, a label has no checks and stays out of the dataset. */
function hasAnswer({ checks }: IGoldenCaseSummary): boolean {
  return Object.keys(checks).length > 0;
}

function LabelResult({ goldenCase }: IGoldenCaseProps) {
  if (!hasAnswer(goldenCase)) return <StatusBadge>Can&apos;t tell</StatusBadge>;
  const problems = ARTIFACT_GOLDEN_CHECKS.filter(
    (check) => goldenCase.checks[check] === 'fail',
  );
  if (!problems.length)
    return <StatusBadge tone="success">No problems</StatusBadge>;
  return (
    <div className="flex flex-wrap gap-1.5">
      {problems.map((check) => (
        <StatusBadge key={check} tone="danger" className="capitalize">
          {describeRubricCheck(check)}
        </StatusBadge>
      ))}
    </div>
  );
}

function LangSmithStatus({ goldenCase }: IGoldenCaseProps) {
  if (goldenCase.removedAt)
    return <StatusBadge tone="warning">Removing</StatusBadge>;
  if (goldenCase.syncedVersion !== goldenCase.version)
    return <StatusBadge tone="warning">Waiting</StatusBadge>;
  return hasAnswer(goldenCase) ? (
    <StatusBadge tone="success">Copied</StatusBadge>
  ) : (
    <StatusBadge>Left out</StatusBadge>
  );
}

export default async function GoldenDatasetPage() {
  const [unlabeled, cases] = await Promise.all([
    listUnlabeledQuestions(),
    listGoldenCases(),
  ]);
  const remaining = unlabeled.length;
  return (
    <div className="min-w-0 space-y-5 px-4 pb-6 pt-4 md:px-0">
      <Link
        href="/evaluations"
        className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-primary"
      >
        <ArrowLeft className="size-4" aria-hidden="true" /> Evaluations
      </Link>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <AdminPageHeader
          title="Golden dataset"
          description="Labeled questions, to measure how far the automatic evaluations can be trusted."
        />
        {remaining > 0 && (
          <Link
            href="/evaluations/golden-dataset/next"
            className={buttonVariants()}
          >
            Label next question
          </Link>
        )}
      </div>
      <GoldenDatasetTabs active="questions" />
      <Card className="overflow-hidden">
        <CardHeader className="p-5">
          <CardTitle className="text-lg">Coverage</CardTitle>
          <CardDescription>
            Aim for about {GOAL} questions with the problem and {GOAL} without
            it before you trust the numbers for a check.
          </CardDescription>
        </CardHeader>
        <Table className="min-w-[640px]">
          <TableHeader>
            <tr>
              <TableHead>Check</TableHead>
              <TableHead>With the problem</TableHead>
              <TableHead>Without it</TableHead>
            </tr>
          </TableHeader>
          <tbody>
            {ARTIFACT_GOLDEN_CHECKS.map((check) => (
              <TableRow key={check}>
                <TableCell>
                  <p className="font-medium capitalize">
                    {describeRubricCheck(check)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {PROBLEMS[check]}
                  </p>
                </TableCell>
                {(['fail', 'pass'] as const).map((result) => {
                  const count = cases.filter(
                    ({ checks }) => checks[check] === result,
                  ).length;
                  return (
                    <TableCell key={result} className="w-1/4 min-w-32">
                      <div className="space-y-1.5 tabular-nums">
                        <span>{count}</span>
                        <ProgressBar
                          value={count}
                          max={GOAL}
                          label={`${describeRubricCheck(check)}: ${result === 'fail' ? 'with the problem' : 'without it'}`}
                        />
                      </div>
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </tbody>
        </Table>
      </Card>
      <Card className="overflow-hidden">
        <CardHeader className="p-5">
          <CardTitle className="text-lg">Labeled questions</CardTitle>
          <CardDescription>
            {cases.length} labeled, {remaining} left. Each label is copied to
            the private LangSmith dataset “{ARTIFACT_GOLDEN_DATASET}”. Use the
            dev split to tune the reviewers and the test split for the final
            check.
          </CardDescription>
        </CardHeader>
        <Table className="min-w-[880px]">
          <TableHeader>
            <tr>
              <TableHead>Question</TableHead>
              <TableHead>Label</TableHead>
              <TableHead>Split</TableHead>
              <TableHead>LangSmith</TableHead>
              <TableHead>Labeled</TableHead>
            </tr>
          </TableHeader>
          <tbody>
            {cases.map((goldenCase) => (
              <TableRow key={goldenCase.id}>
                <TableCell className="max-w-md">
                  <Link
                    href={`/evaluations/golden-dataset/${goldenCase.evaluationId}/${goldenCase.questionIndex + 1}`}
                    className="line-clamp-2 break-words font-medium leading-snug hover:text-primary hover:underline"
                  >
                    {goldenCase.content.question.question}
                  </Link>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {goldenCase.quizTitle} · question{' '}
                    {goldenCase.questionIndex + 1}
                  </p>
                </TableCell>
                <TableCell>
                  <LabelResult goldenCase={goldenCase} />
                </TableCell>
                <TableCell>
                  {hasAnswer(goldenCase) && goldenCase.split}
                </TableCell>
                <TableCell>
                  <LangSmithStatus goldenCase={goldenCase} />
                </TableCell>
                <TableCell className="whitespace-nowrap tabular-nums text-muted-foreground">
                  {goldenCase.labeledAt.slice(0, 10)}
                </TableCell>
              </TableRow>
            ))}
            {!cases.length && (
              <tr>
                <TableCell colSpan={5} className="py-12 text-center">
                  <ClipboardCheck
                    className="mx-auto mb-2 size-6 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <p className="font-medium">No labeled questions yet</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {remaining
                      ? `${remaining} questions from existing evaluations are ready to label.`
                      : 'Evaluate some quizzes first. Their questions can then be labeled here.'}
                  </p>
                </TableCell>
              </tr>
            )}
          </tbody>
        </Table>
      </Card>
    </div>
  );
}
