import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import {
  artifactExperimentRequestSchema,
  DEFAULT_EXPERIMENT_BUDGET_USD,
  DEFAULT_EXPERIMENT_REPETITIONS,
} from '@shared-types/artifact-experiments';
import { shippedRubricWording } from '@shared-types/diagram-quiz-rubric-wording';
import { AdminPageHeader } from '@admin/components/layout/AdminPageHeader';
import { Card, CardContent } from '@admin/components/ui/Card';
import { readArtifactEvaluationSettings } from '@admin/data/artifact-evaluations';
import { readExperiment } from '@admin/data/artifact-experiments';
import { ExperimentForm } from '../_components/ExperimentForm';

export const dynamic = 'force-dynamic';

interface INewExperimentPageProps {
  searchParams: Promise<{ from?: string }>;
}

export default async function NewExperimentPage({
  searchParams,
}: INewExperimentPageProps) {
  const { from } = await searchParams;
  const [{ rubricModel }, earlier] = await Promise.all([
    readArtifactEvaluationSettings(),
    from ? readExperiment(from) : undefined,
  ]);
  const initial = earlier
    ? // Leaves out its answers, which the browser does not need.
      { ...artifactExperimentRequestSchema.parse(earlier), note: '' }
    : {
        model: rubricModel,
        wording: shippedRubricWording(rubricModel),
        repetitions: DEFAULT_EXPERIMENT_REPETITIONS,
        budgetUsd: DEFAULT_EXPERIMENT_BUDGET_USD,
        note: '',
      };
  return (
    <div className="min-w-0 space-y-5 px-4 pb-6 pt-4 md:px-0">
      <Link
        href="/evaluations/golden-dataset/experiments"
        className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-primary"
      >
        <ArrowLeft className="size-4" aria-hidden="true" /> Experiments
      </Link>
      <AdminPageHeader
        title="New experiment"
        description={
          earlier
            ? 'Starts from the model and wording of an earlier experiment. Runs on the dev split.'
            : 'Starts from the live reviewer and its wording. Change the model, the wording or both. Runs on the dev split.'
        }
      />
      <Card>
        <CardContent className="p-5">
          <ExperimentForm initial={initial} />
        </CardContent>
      </Card>
    </div>
  );
}
