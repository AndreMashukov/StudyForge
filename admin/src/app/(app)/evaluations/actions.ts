'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  queueArtifactReevaluation,
  queueUnevaluatedDiagramQuizzes,
  reviewArtifactEvaluation,
  reviewArtifactEvaluationQuestion,
  readArtifactEvaluationSettings,
  saveArtifactEvaluationSettings,
} from '@admin/data/artifact-evaluations';

export async function saveEvaluationSettingsAction(form: FormData) {
  await saveArtifactEvaluationSettings({
    enabled: form.get('enabled') === 'on',
    judgeModel: form.get('judgeModel'),
    rubricModel:
      form.get('rubricModel') ??
      (await readArtifactEvaluationSettings()).rubricModel,
    maxDailyRequests: Number(form.get('maxDailyRequests')),
    extendTraceRetention: form.get('extendTraceRetention') === 'on',
  });
  revalidatePath('/evaluations');
}

export async function backfillEvaluationsAction() {
  const count = await queueUnevaluatedDiagramQuizzes();
  revalidatePath('/evaluations');
  redirect(`/evaluations?queued=${count}`);
}

export async function reevaluateAction(id: string) {
  const next = await queueArtifactReevaluation(id);
  revalidatePath('/evaluations');
  redirect(`/evaluations/${next}`);
}

export async function reviewEvaluationAction(id: string, form: FormData) {
  await reviewArtifactEvaluation(id, {
    verdict: form.get('verdict'),
    note: form.get('note'),
  });
  revalidatePath(`/evaluations/${id}`);
  revalidatePath('/evaluations');
}

export async function reviewQuestionAction(
  id: string,
  questionIndex: number,
  form: FormData,
) {
  await reviewArtifactEvaluationQuestion(id, questionIndex, {
    verdict: form.get('verdict'),
    note: form.get('note'),
  });
  revalidatePath(`/evaluations/${id}`);
}
