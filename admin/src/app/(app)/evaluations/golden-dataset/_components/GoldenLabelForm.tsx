'use client';

import {
  useId,
  useState,
  useTransition,
  type FormEvent,
  type ReactNode,
} from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { LoaderCircle } from 'lucide-react';
import {
  DIAGRAM_QUIZ_OPTIONS,
  type DiagramQuizOption,
  type IArtifactGoldenLabel,
} from '@shared-types/artifact-golden-cases';
import { Button, buttonVariants } from '@admin/components/ui/Button';
import { Checkbox } from '@admin/components/ui/Checkbox';
import { Textarea } from '@admin/components/ui/Textarea';
import { removeGoldenLabelAction, saveGoldenLabelAction } from '../actions';

/** `rightOptions` is undefined until that question is answered. */
interface IGoldenLabelDraft extends Omit<IArtifactGoldenLabel, 'rightOptions'> {
  rightOptions?: IArtifactGoldenLabel['rightOptions'];
}

const EMPTY_DRAFT: IGoldenLabelDraft = {
  tooEasyOptions: [],
  giveawayOptions: [],
  badHint: false,
  breaksInstructions: false,
  unclearQuestion: false,
  note: '',
};

/** Keeps the options in their usual order. */
function toggle(
  options: DiagramQuizOption[],
  toggled: DiagramQuizOption,
): DiagramQuizOption[] {
  return DIAGRAM_QUIZ_OPTIONS.filter(
    (option) => options.includes(option) !== (option === toggled),
  );
}

interface IChoiceProps {
  isChosen: boolean;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}

function Choice({ isChosen, ...props }: IChoiceProps) {
  return (
    <Button
      {...props}
      type="button"
      size="sm"
      variant={isChosen ? 'default' : 'outline'}
      aria-pressed={isChosen}
    />
  );
}

interface IOptionChoicesProps {
  legend: string;
  help: string;
  chosen: DiagramQuizOption[];
  onToggle: (option: DiagramQuizOption) => void;
  disabledOptions?: DiagramQuizOption[];
  children?: ReactNode;
}

function OptionChoices({
  legend,
  help,
  chosen,
  onToggle,
  disabledOptions,
  children,
}: IOptionChoicesProps) {
  const helpId = useId();
  return (
    <fieldset className="space-y-2" aria-describedby={helpId}>
      <legend className="text-sm font-medium">{legend}</legend>
      <p id={helpId} className="text-xs text-muted-foreground">
        {help}
      </p>
      <div className="flex flex-wrap gap-2">
        {DIAGRAM_QUIZ_OPTIONS.map((option) => (
          <Choice
            key={option}
            isChosen={chosen.includes(option)}
            onClick={() => onToggle(option)}
            disabled={disabledOptions?.includes(option)}
          >
            {option}
          </Choice>
        ))}
        {children}
      </div>
    </fieldset>
  );
}

interface IGoldenLabelFormProps {
  evaluationId: string;
  questionIndex: number;
  caseId: string;
  hasHint: boolean;
  hasInstructions: boolean;
  savedLabel?: IArtifactGoldenLabel;
}

export function GoldenLabelForm({
  evaluationId,
  questionIndex,
  caseId,
  hasHint,
  hasInstructions,
  savedLabel,
}: IGoldenLabelFormProps) {
  const router = useRouter();
  const [draft, setDraft] = useState<IGoldenLabelDraft>(
    savedLabel ?? EMPTY_DRAFT,
  );
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();
  const { rightOptions } = draft;
  const nextHref = savedLabel
    ? '/evaluations/golden-dataset'
    : `/evaluations/golden-dataset/next?after=${caseId}`;

  const update = (changes: Partial<IGoldenLabelDraft>) =>
    setDraft({ ...draft, ...changes });

  const handleRightOption = (option: DiagramQuizOption) => {
    const next = toggle(rightOptions ?? [], option);
    update({
      // Without any option left, the question is open again. "None of them" is an answer.
      rightOptions: next.length ? next : undefined,
      tooEasyOptions: draft.tooEasyOptions.filter(
        (tooEasy) => !next.includes(tooEasy),
      ),
    });
  };

  const run = (action: () => Promise<{ error?: string }>) =>
    startTransition(async () => {
      setError(undefined);
      try {
        const result = await action();
        if (result.error) setError(result.error);
        else router.push(nextHref);
      } catch {
        setError(
          "That didn't work, but your answers are still here. Try again, or reload the page if that doesn't help.",
        );
      }
    });

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    run(() => saveGoldenLabelAction(evaluationId, questionIndex, draft));
  };

  const handleRemove = () => {
    if (
      window.confirm(
        'Remove this label? The question then leaves the LangSmith dataset too.',
      )
    )
      run(() => removeGoldenLabelAction(caseId));
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <OptionChoices
        legend="Which options are right, going by the lesson?"
        help="Choose all that the lesson supports. If options differ only in the direction of their arrows, and neither the question nor the lesson gives a direction, they are equally right."
        chosen={rightOptions ?? []}
        onToggle={handleRightOption}
      >
        <Choice
          isChosen={rightOptions?.length === 0}
          onClick={() =>
            update({
              rightOptions: rightOptions?.length === 0 ? undefined : [],
            })
          }
        >
          None of them
        </Choice>
        <Choice
          isChosen={rightOptions === null}
          onClick={() =>
            update({ rightOptions: rightOptions === null ? undefined : null })
          }
        >
          I can&apos;t tell
        </Choice>
      </OptionChoices>
      {rightOptions === null ? (
        <p className="text-sm text-muted-foreground">
          The question then stays out of the dataset.
        </p>
      ) : (
        <>
          <OptionChoices
            legend="Which wrong options are too easy to rule out?"
            help="For example, because they show a step from another part of the topic. A mistake within the step that the question asks about is fine."
            chosen={draft.tooEasyOptions}
            onToggle={(option) =>
              update({ tooEasyOptions: toggle(draft.tooEasyOptions, option) })
            }
            disabledOptions={rightOptions}
          />
          <OptionChoices
            legend="Which options stand out by their looks?"
            help="Choose an option if its size, formatting, icons or cut-off labels help to pick it or rule it out without knowing the subject."
            chosen={draft.giveawayOptions}
            onToggle={(option) =>
              update({ giveawayOptions: toggle(draft.giveawayOptions, option) })
            }
          />
          <fieldset className="space-y-3">
            <legend className="mb-2 text-sm font-medium">Other problems</legend>
            {hasHint && (
              <Checkbox
                checked={draft.badHint}
                onChange={(badHint) => update({ badHint })}
                label="The hint gives the answer away or misleads"
                className="flex"
              />
            )}
            {hasInstructions && (
              <Checkbox
                checked={draft.breaksInstructions}
                onChange={(breaksInstructions) =>
                  update({ breaksInstructions })
                }
                label="The question goes against the instructions"
                className="flex"
              />
            )}
            <Checkbox
              checked={draft.unclearQuestion}
              onChange={(unclearQuestion) => update({ unclearQuestion })}
              label="The question is unclear or doesn't test a meaningful concept"
              className="flex"
            />
          </fieldset>
        </>
      )}
      <Textarea
        label="Note (optional)"
        value={draft.note}
        onChange={(event) => update({ note: event.target.value })}
        maxLength={2000}
        rows={2}
      />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="submit"
          disabled={isPending || rightOptions === undefined}
          aria-busy={isPending}
        >
          {isPending && (
            <LoaderCircle
              className="mr-2 size-4 animate-spin"
              aria-hidden="true"
            />
          )}
          {savedLabel ? 'Save' : 'Save and next'}
        </Button>
        <Link href={nextHref} className={buttonVariants({ variant: 'ghost' })}>
          {savedLabel ? 'Cancel' : 'Skip'}
        </Link>
        {savedLabel && (
          <Button
            type="button"
            variant="outline"
            className="sm:ml-auto"
            disabled={isPending}
            onClick={handleRemove}
          >
            Remove label
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Saving copies the question, its lesson and its instructions to the
        private LangSmith dataset. They stay there, even if the learner deletes
        them, until you remove the label.
      </p>
    </form>
  );
}
