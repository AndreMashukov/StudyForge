import Link from 'next/link';
import {
  isMisjudged,
  type IExperimentJudgement,
} from '@shared-types/artifact-experiments';
import { DIAGRAM_QUIZ_OPTIONS } from '@shared-types/artifact-golden-cases';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@admin/components/ui/Card';
import { StatusBadge } from '@admin/components/ui/StatusBadge';
import type { IExperimentQuestion } from '@admin/data/artifact-experiments';
import { DiagramPreview } from '../../../_components/DiagramPreview';
import { describeRubricCheck } from '../../../_components/rubric-labels';

interface IJudgementProps {
  judgement: IExperimentJudgement;
}

function Judgement({ judgement }: IJudgementProps) {
  const { check, expected, answers } = judgement;
  const failed = answers.filter(({ outcome }) => outcome === 'fail').length;
  const unclear = answers.filter(({ outcome }) => outcome === 'unclear').length;
  const isMiss = expected === 'fail';
  const count = isMiss ? answers.length - failed : failed;
  const probabilities = answers.flatMap(({ probability }) =>
    probability === undefined ? [] : [`${Math.round(probability * 100)}%`],
  );
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <StatusBadge tone={isMiss ? 'danger' : 'warning'}>
        {isMiss ? 'Missed' : 'False alarm'}
      </StatusBadge>
      <span className="font-medium first-letter:uppercase">
        {describeRubricCheck(check)}
      </span>
      <span className="text-muted-foreground">
        in {count} of {answers.length} {answers.length === 1 ? 'run' : 'runs'}
        {unclear > 0 && `, ${unclear} inconclusive`}
        {probabilities.length > 0 &&
          ` · chance of a problem: ${probabilities.join(', ')}`}
      </span>
    </li>
  );
}

interface IMisjudgedQuestionsProps {
  judgements: IExperimentJudgement[];
  questions: ReadonlyMap<string, IExperimentQuestion>;
}

export function MisjudgedQuestions({
  judgements,
  questions,
}: IMisjudgedQuestionsProps) {
  const misjudged = [...questions].flatMap(([caseId, question]) => {
    const own = judgements.filter(
      (judgement) => judgement.caseId === caseId && isMisjudged(judgement),
    );
    return own.length ? [{ caseId, question, judgements: own }] : [];
  });
  return (
    <Card>
      <CardHeader className="p-5">
        <CardTitle className="text-lg">
          Misjudged questions ({misjudged.length})
        </CardTitle>
        <CardDescription>
          Where at least one run went against the label. If the label is wrong,
          correct it: the scores follow.
        </CardDescription>
      </CardHeader>
      {misjudged.length > 0 && (
        <CardContent className="divide-y divide-border/60 px-5 pb-5">
          {misjudged.map(({ caseId, question, judgements: own }) => {
            const { evaluationId, quizTitle, questionIndex, content } =
              question;
            return (
              <div key={caseId} className="space-y-3 py-5 first:pt-0 last:pb-0">
                <div>
                  <Link
                    href={`/evaluations/golden-dataset/${evaluationId}/${questionIndex + 1}`}
                    className="break-words font-medium leading-snug hover:text-primary hover:underline"
                  >
                    {content.question.question}
                  </Link>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {quizTitle} · question {questionIndex + 1}
                  </p>
                </div>
                <ul className="space-y-1.5">
                  {own.map((judgement) => (
                    <Judgement key={judgement.check} judgement={judgement} />
                  ))}
                </ul>
                <DiagramPreview
                  diagrams={content.question.diagrams}
                  storedAnswer={
                    DIAGRAM_QUIZ_OPTIONS[content.question.correctAnswer]
                  }
                />
              </div>
            );
          })}
        </CardContent>
      )}
    </Card>
  );
}
