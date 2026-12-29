import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { DIAGRAM_QUIZ_OPTIONS } from '@shared-types/artifact-golden-cases';
import { AdminPageHeader } from '@admin/components/layout/AdminPageHeader';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@admin/components/ui/Card';
import { buttonVariants } from '@admin/components/ui/Button';
import { readGoldenQuestion } from '@admin/data/artifact-golden-cases';
import { DiagramGrid } from '../../../_components/DiagramPreview';
import { GoldenLabelForm } from '../../_components/GoldenLabelForm';
import { LessonFrame } from '../../_components/LessonFrame';

export const dynamic = 'force-dynamic';

interface IGoldenQuestionPageProps {
  params: Promise<{ evaluationId: string; question: string }>;
}

export default async function GoldenQuestionPage({
  params,
}: IGoldenQuestionPageProps) {
  const { evaluationId, question: position } = await params;
  const questionIndex = Number(position) - 1;
  const data = await readGoldenQuestion(evaluationId, questionIndex);
  if (!data) notFound();
  const backLink = (
    <Link
      href="/evaluations/golden-dataset"
      className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-primary"
    >
      <ArrowLeft className="size-4" aria-hidden="true" /> Golden dataset
    </Link>
  );
  if ('problem' in data)
    return (
      <div className="min-w-0 space-y-5 px-4 pb-6 pt-4 md:px-0">
        {backLink}
        <AdminPageHeader
          title="This question can't be labeled"
          description={data.problem}
        />
        <div className="flex flex-wrap gap-2">
          <Link
            href={`/evaluations/golden-dataset/next?after=${data.caseId}`}
            className={buttonVariants()}
          >
            Label next question
          </Link>
          <Link
            href={`/evaluations/${evaluationId}`}
            className={buttonVariants({ variant: 'outline' })}
          >
            Open evaluation
          </Link>
        </div>
      </div>
    );
  const { caseId, questionCount, owner, draft, saved } = data;
  const { question, lessons, instructions } = draft.content;
  const hasInstructions = Boolean(instructions.trim());
  return (
    <div className="min-w-0 space-y-5 px-4 pb-6 pt-4 md:px-0">
      {backLink}
      <AdminPageHeader
        title={draft.quizTitle}
        description={`Question ${questionIndex + 1} of ${questionCount} · quiz of ${owner}`}
      />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Card className="flex h-[32rem] flex-col overflow-hidden xl:sticky xl:top-4 xl:h-[calc(100vh-7rem)]">
          <CardHeader className="p-5 pb-3">
            <CardTitle className="text-lg">Lesson</CardTitle>
          </CardHeader>
          <LessonFrame lessons={lessons} />
        </Card>
        <div className="min-w-0 space-y-4">
          <Card>
            <CardHeader className="p-5 pb-3">
              <CardTitle className="text-lg leading-relaxed">
                {question.question}
              </CardTitle>
              {question.hint && (
                <CardDescription>Hint: {question.hint}</CardDescription>
              )}
            </CardHeader>
            <CardContent className="px-5 pb-5">
              {/* The stored key would sway a first label, so it stays hidden until one is saved. */}
              <DiagramGrid
                isLarge
                diagrams={question.diagrams}
                storedAnswer={
                  saved && DIAGRAM_QUIZ_OPTIONS[question.correctAnswer]
                }
              />
            </CardContent>
          </Card>
          {hasInstructions && (
            <Card>
              <CardHeader className="p-5 pb-3">
                <CardTitle className="text-lg">Instructions</CardTitle>
                <CardDescription>
                  What the learner asked for, as the automatic reviewers got it
                </CardDescription>
              </CardHeader>
              <CardContent className="px-5 pb-5">
                <details className="text-sm">
                  <summary className="w-fit cursor-pointer font-medium hover:text-primary">
                    Show instructions
                  </summary>
                  <p className="mt-2 whitespace-pre-wrap break-words text-muted-foreground">
                    {instructions.trim()}
                  </p>
                </details>
              </CardContent>
            </Card>
          )}
          <Card>
            <CardContent className="p-5">
              <GoldenLabelForm
                evaluationId={evaluationId}
                questionIndex={questionIndex}
                caseId={caseId}
                hasHint={Boolean(question.hint)}
                hasInstructions={hasInstructions}
                savedLabel={saved?.label}
              />
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
