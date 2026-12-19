import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, Lock, Mic, Square } from 'lucide-react';
import { SPOKEN_ANSWER_MAX_SECONDS } from '@shared-types';
import {
  formatSpokenAnswerTime,
  type ISpokenAnswerState,
  type SpokenAnswerController,
} from '@studyforge/client-data/scratch-pad/spokenAnswerController';
import { Button } from '../../ui/Button';

/** Whether the learner's plan includes speaking answers. */
export type SpokenAnswerAccess = 'loading' | 'included' | 'locked';

interface ISpokenAnswerControls {
  access: SpokenAnswerAccess;
  state: ISpokenAnswerState;
  controller: SpokenAnswerController;
  disabled: boolean;
}

export function SpokenAnswerControls({
  access,
  state,
  controller,
  disabled,
}: ISpokenAnswerControls) {
  const [showPlanNote, setShowPlanNote] = useState(false);

  if (access === 'locked') {
    return (
      <>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="gap-2 text-muted-foreground"
          aria-expanded={showPlanNote}
          onClick={() => setShowPlanNote((shown) => !shown)}
        >
          <Lock size={14} aria-hidden />
          Speak
        </Button>
        {showPlanNote ? (
          <p className="text-sm text-muted-foreground" role="status">
            Speaking your answer is included in paid plans.{' '}
            <Link
              to="/usage"
              className="text-primary underline-offset-4 hover:underline"
            >
              See plans
            </Link>
          </p>
        ) : null}
      </>
    );
  }

  if (state.status === 'recording') {
    return (
      <>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="gap-2"
          onClick={controller.stop}
        >
          <Square
            size={12}
            className="fill-destructive text-destructive"
            aria-hidden
          />
          Stop
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={controller.reset}
        >
          Cancel
        </Button>
        <span className="text-sm tabular-nums text-muted-foreground">
          <span className="sr-only" role="status">
            Recording
          </span>
          {formatSpokenAnswerTime(state.seconds)} /{' '}
          {formatSpokenAnswerTime(SPOKEN_ANSWER_MAX_SECONDS)}
        </span>
      </>
    );
  }

  if (state.status === 'transcribing') {
    return (
      <>
        <span
          className="inline-flex items-center gap-2 text-sm text-muted-foreground"
          role="status"
        >
          <Loader2 size={14} className="animate-spin" aria-hidden />
          Writing your answer…
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={controller.reset}
        >
          Cancel
        </Button>
      </>
    );
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="gap-2"
        disabled={
          disabled || access === 'loading' || state.status === 'starting'
        }
        onClick={() => {
          void controller.start();
        }}
      >
        <Mic size={14} aria-hidden />
        {state.status === 'starting' ? 'Starting…' : 'Speak'}
      </Button>
      {state.failure ? (
        <span
          className="inline-flex flex-wrap items-center gap-2 text-sm text-destructive"
          role="alert"
        >
          {state.failure.message}
          {state.failure.canRetry ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled}
              onClick={controller.retry}
            >
              Try again
            </Button>
          ) : null}
        </span>
      ) : null}
    </>
  );
}
