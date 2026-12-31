'use client';

import { useState, useTransition, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronDown, LoaderCircle } from 'lucide-react';
import { isDecisionRubricModel } from '@shared-types/artifact-evaluations';
import {
  MAX_EXPERIMENT_BUDGET_USD,
  MAX_EXPERIMENT_REPETITIONS,
  MAX_RUBRIC_WORDING_LENGTH,
  type IArtifactExperimentRequest,
} from '@shared-types/artifact-experiments';
import {
  ARTIFACT_GOLDEN_CHECKS,
  type ArtifactGoldenCheck,
} from '@shared-types/artifact-golden-cases';
import {
  shippedRubricWording,
  type DiagramQuizRubricWording,
} from '@shared-types/diagram-quiz-rubric-wording';
import { Button, buttonVariants } from '@admin/components/ui/Button';
import { Input } from '@admin/components/ui/Input';
import { Label } from '@admin/components/ui/Label';
import { StatusBadge } from '@admin/components/ui/StatusBadge';
import { Textarea } from '@admin/components/ui/Textarea';
import { describeRubricCheck } from '../../../_components/rubric-labels';
import { startExperimentAction } from '../actions';

interface IExperimentFormProps {
  initial: IArtifactExperimentRequest;
}

export function ExperimentForm({ initial }: IExperimentFormProps) {
  const router = useRouter();
  const [model, setModel] = useState(initial.model);
  const [repetitions, setRepetitions] = useState(String(initial.repetitions));
  const [budgetUsd, setBudgetUsd] = useState(String(initial.budgetUsd));
  const [note, setNote] = useState(initial.note);
  // Only the changed checks, so that the others follow the type of model.
  const [changes, setChanges] = useState<Partial<DiagramQuizRubricWording>>(
    () => {
      const shipped = shippedRubricWording(initial.model);
      return Object.fromEntries(
        ARTIFACT_GOLDEN_CHECKS.flatMap((check) =>
          initial.wording[check] === shipped[check]
            ? []
            : [[check, initial.wording[check]]],
        ),
      );
    },
  );
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();

  const shipped = shippedRubricWording(model.trim());
  const wording: DiagramQuizRubricWording = { ...shipped, ...changes };
  const isChanged = (check: ArtifactGoldenCheck) =>
    wording[check] !== shipped[check];

  const handleReset = (check: ArtifactGoldenCheck) => {
    const { [check]: _removed, ...others } = changes;
    setChanges(others);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // Not left to the browser, which cannot point at a field that is folded away.
    const empty = ARTIFACT_GOLDEN_CHECKS.find(
      (check) => !wording[check].trim(),
    );
    if (empty) {
      setError(`The wording of “${describeRubricCheck(empty)}” is empty.`);
      return;
    }
    startTransition(async () => {
      setError(undefined);
      try {
        const result = await startExperimentAction({
          model,
          wording,
          repetitions: Number(repetitions),
          budgetUsd: Number(budgetUsd),
          note,
        });
        if (result.id)
          router.push(`/evaluations/golden-dataset/experiments/${result.id}`);
        else setError(result.error);
      } catch {
        setError(
          "That didn't work, but your entries are still here. Check the list of experiments before you try again, in case it did start.",
        );
      }
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="space-y-1.5 lg:col-span-2">
          <Label htmlFor="experiment-model">Reviewer model</Label>
          <Input
            id="experiment-model"
            value={model}
            onChange={(event) => setModel(event.target.value)}
            aria-describedby="experiment-model-help"
            autoCapitalize="none"
            spellCheck={false}
            required
            maxLength={160}
          />
          <p
            id="experiment-model-help"
            className="text-xs text-muted-foreground"
          >
            {isDecisionRubricModel(model.trim())
              ? 'A decision model: it gives a probability for each check, and is asked about each question on its own.'
              : 'An OpenRouter ID that is not a Jev decision model is asked as a chat model, which has to support JSON output.'}
          </p>
          {model.trim().endsWith(':free') && (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              OpenRouter limits how many requests an account can make to free
              models each day. The blind answer judge of the automatic
              evaluations may use a free model too, so this experiment could
              hold them up.
            </p>
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="experiment-repetitions">Repetitions</Label>
          <Input
            id="experiment-repetitions"
            type="number"
            min={1}
            max={MAX_EXPERIMENT_REPETITIONS}
            required
            value={repetitions}
            onChange={(event) => setRepetitions(event.target.value)}
            aria-describedby="experiment-repetitions-help"
          />
          <p
            id="experiment-repetitions-help"
            className="text-xs text-muted-foreground"
          >
            Answers vary between identical requests. Several runs show by how
            much.
          </p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="experiment-budget">Spending limit in USD</Label>
          <Input
            id="experiment-budget"
            type="number"
            min={0.01}
            max={MAX_EXPERIMENT_BUDGET_USD}
            step={0.01}
            required
            value={budgetUsd}
            onChange={(event) => setBudgetUsd(event.target.value)}
            aria-describedby="experiment-budget-help"
          />
          <p
            id="experiment-budget-help"
            className="text-xs text-muted-foreground"
          >
            Once the reported cost reaches it, no further review starts. The
            answers so far stay. Does not count towards the daily request limit.
          </p>
        </div>
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Wording of the checks</legend>
        <p className="text-xs text-muted-foreground">
          Starts with what the evaluations use for this type of model. A change
          here only applies to this experiment.
        </p>
        <div className="divide-y divide-border/60 rounded-xl border border-border/60">
          {ARTIFACT_GOLDEN_CHECKS.map((check) => (
            <details key={check} className="group">
              <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                <ChevronDown
                  className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
                  aria-hidden="true"
                />
                <span className="capitalize">{describeRubricCheck(check)}</span>
                {isChanged(check) && (
                  <StatusBadge tone="info">Changed</StatusBadge>
                )}
              </summary>
              <div className="space-y-2 px-4 pb-4">
                <Textarea
                  aria-label={`Wording: ${describeRubricCheck(check)}`}
                  value={wording[check]}
                  onChange={(event) =>
                    setChanges({ ...changes, [check]: event.target.value })
                  }
                  rows={5}
                  maxLength={MAX_RUBRIC_WORDING_LENGTH}
                  showCharCount
                />
                {isChanged(check) && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => handleReset(check)}
                  >
                    Reset
                  </Button>
                )}
              </div>
            </details>
          ))}
        </div>
      </fieldset>
      <Textarea
        label="Note (optional)"
        value={note}
        onChange={(event) => setNote(event.target.value)}
        maxLength={500}
        rows={2}
      />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={isPending} aria-busy={isPending}>
          {isPending && (
            <LoaderCircle
              className="mr-2 size-4 animate-spin"
              aria-hidden="true"
            />
          )}
          Start on dev
        </Button>
        <Link
          href="/evaluations/golden-dataset/experiments"
          className={buttonVariants({ variant: 'ghost' })}
        >
          Cancel
        </Link>
      </div>
    </form>
  );
}
