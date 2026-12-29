import { redirect } from 'next/navigation';
import { findNextGoldenQuestion } from '@admin/data/artifact-golden-cases';

export const dynamic = 'force-dynamic';

interface INextGoldenQuestionPageProps {
  searchParams: Promise<{ after?: string }>;
}

/** Picks the next question when it is opened, as other labels may have been saved by then. */
export default async function NextGoldenQuestionPage({
  searchParams,
}: INextGoldenQuestionPageProps) {
  const next = await findNextGoldenQuestion((await searchParams).after);
  redirect(
    next
      ? `/evaluations/golden-dataset/${next.evaluationId}/${next.questionIndex + 1}`
      : '/evaluations/golden-dataset',
  );
}
