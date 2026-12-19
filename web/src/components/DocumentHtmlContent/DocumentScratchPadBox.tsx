import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  SCRATCH_PAD_ANSWER_MAX_LENGTH,
  type EvaluateScratchPadAnswerResponse,
  type IScratchPad,
  type IScratchPadAttempt,
  type SaveScratchPadAnswerResponse,
} from '@shared-types';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { Textarea } from '../ui/Textarea';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '../ui/Tooltip';
import { RefreshCw, RotateCcw } from 'lucide-react';
import {
  appendSpokenText,
  type ISpokenAnswerClip,
} from '@studyforge/client-data/scratch-pad/spokenAnswerController';
import { cn } from '../../lib/utils';
import { isScratchPadQuestionChangedError } from './scratchPadErrors';
import {
  SpokenAnswerControls,
  useSpokenAnswer,
  type SpokenAnswerAccess,
} from './SpokenAnswer';

export type ScratchPadInteractionMode = 'reveal' | 'answer';

export interface IDocumentScratchPadBox {
  pad: IScratchPad;
  onRegenerate?: (sectionIndex: number) => Promise<void>;
  onClearMemory?: (sectionIndex: number) => Promise<void>;
  onEvaluate?: (
    sectionIndex: number,
    question: string,
    userAnswer: string,
  ) => Promise<EvaluateScratchPadAnswerResponse>;
  onSaveAnswer?: (
    sectionIndex: number,
    attempt: IScratchPadAttempt,
  ) => Promise<SaveScratchPadAnswerResponse>;
  onTranscribe?: (
    sectionIndex: number,
    question: string,
    clip: ISpokenAnswerClip,
  ) => Promise<string>;
  spokenAnswerAccess?: SpokenAnswerAccess;
}

export function DocumentScratchPadBox({
  pad,
  onRegenerate,
  onClearMemory,
  onEvaluate,
  onSaveAnswer,
  onTranscribe,
  spokenAnswerAccess = 'loading',
}: IDocumentScratchPadBox) {
  const [mode, setMode] = useState<ScratchPadInteractionMode>('reveal');
  const [revealed, setRevealed] = useState(false);
  const [typedAnswer, setTypedAnswer] = useState('');
  const [checkResult, setCheckResult] =
    useState<EvaluateScratchPadAnswerResponse | null>(null);
  // Graded answers that did not reach Notes. Kept while the learner moves on, so
  // editing the answer or getting a new question does not lose them.
  const [unsavedAttempts, setUnsavedAttempts] = useState<IScratchPadAttempt[]>(
    [],
  );
  const [isSaving, setIsSaving] = useState(false);
  const [isRegenerating, setIsRegenerating] = useState(false);
  const [isClearing, setIsClearing] = useState(false);
  const [isChecking, setIsChecking] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const typedAnswerRef = useRef(typedAnswer);
  typedAnswerRef.current = typedAnswer;

  const memoryCount = pad.avoidedQuestions?.length ?? 0;
  const busy = isRegenerating || isClearing || isChecking;

  useEffect(() => {
    typedAnswerRef.current = '';
    setRevealed(false);
    setTypedAnswer('');
    setCheckResult(null);
    setErrorMessage(null);
  }, [pad.question, pad.answer]);

  const handleRegenerate = useCallback(async () => {
    if (!onRegenerate || busy) {
      return;
    }
    setIsRegenerating(true);
    setRevealed(false);
    setCheckResult(null);
    setErrorMessage(null);
    try {
      await onRegenerate(pad.sectionIndex);
    } catch {
      setErrorMessage('Could not generate a different question. Try again.');
    } finally {
      setIsRegenerating(false);
    }
  }, [busy, onRegenerate, pad.sectionIndex]);

  const handleClearMemory = useCallback(async () => {
    if (!onClearMemory || busy || memoryCount === 0) {
      return;
    }
    setIsClearing(true);
    setErrorMessage(null);
    try {
      await onClearMemory(pad.sectionIndex);
    } catch {
      setErrorMessage('Could not reset memory. Try again.');
    } finally {
      setIsClearing(false);
    }
  }, [busy, memoryCount, onClearMemory, pad.sectionIndex]);

  const handleAnswerChange = useCallback((value: string) => {
    typedAnswerRef.current = value;
    setTypedAnswer(value);
    setCheckResult(null);
    setErrorMessage(null);
  }, []);

  const spokenAnswer = useSpokenAnswer({
    question: pad.question,
    transcribe: (clip) =>
      onTranscribe
        ? onTranscribe(pad.sectionIndex, pad.question, clip)
        : Promise.reject(new Error('Speaking is unavailable')),
    onText: (text) =>
      handleAnswerChange(appendSpokenText(typedAnswerRef.current, text)),
  });
  const speaking = spokenAnswer.state.status !== 'idle';
  const answerTooLong =
    typedAnswer.trim().length > SCRATCH_PAD_ANSWER_MAX_LENGTH;

  const handleCheck = useCallback(async () => {
    if (
      !onEvaluate ||
      busy ||
      speaking ||
      answerTooLong ||
      !typedAnswer.trim()
    ) {
      return;
    }
    const submitted = typedAnswer.trim();
    setIsChecking(true);
    setCheckResult(null);
    setErrorMessage(null);
    try {
      const result = await onEvaluate(
        pad.sectionIndex,
        pad.question,
        submitted,
      );
      const { note } = result;
      if (note?.status === 'failed') {
        setUnsavedAttempts((current) => [...current, note.attempt]);
      }
      if (typedAnswerRef.current.trim() !== submitted) {
        return;
      }
      setCheckResult(result);
    } catch (error) {
      if (typedAnswerRef.current.trim() !== submitted) {
        return;
      }
      setErrorMessage(
        isScratchPadQuestionChangedError(error)
          ? 'This question was replaced while you were answering. Reload the document to see the new one.'
          : 'Could not evaluate your answer. Try again.',
      );
    } finally {
      setIsChecking(false);
    }
  }, [
    answerTooLong,
    busy,
    onEvaluate,
    pad.question,
    pad.sectionIndex,
    speaking,
    typedAnswer,
  ]);

  const handleRetrySave = useCallback(async () => {
    if (!onSaveAnswer || isSaving) {
      return;
    }
    setIsSaving(true);
    try {
      for (const attempt of unsavedAttempts) {
        const { noteId } = await onSaveAnswer(pad.sectionIndex, attempt);
        setUnsavedAttempts((current) =>
          current.filter(({ id }) => id !== attempt.id),
        );
        setCheckResult((current) =>
          current?.note?.status === 'failed' &&
          current.note.attempt.id === attempt.id
            ? { ...current, note: { status: 'saved', noteId } }
            : current,
        );
      }
    } catch {
      // The answer stays listed as unsaved, so the learner can try again.
    } finally {
      setIsSaving(false);
    }
  }, [isSaving, onSaveAnswer, pad.sectionIndex, unsavedAttempts]);

  return (
    <div
      className={cn(
        'my-6 rounded-lg border border-primary/25 bg-primary/5 px-4 py-4',
        'shadow-sm',
      )}
      data-testid={`scratch-pad-${pad.sectionIndex}`}
    >
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          Scratchpad
        </p>
        <div className="inline-flex shrink-0 rounded-md border border-border p-0.5">
          <button
            type="button"
            className={cn(
              'rounded px-2.5 py-1 text-xs font-medium transition-colors',
              mode === 'reveal'
                ? 'bg-background text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground',
            )}
            onClick={() => {
              // Never keep recording behind a hidden control.
              spokenAnswer.controller.stop();
              setMode('reveal');
            }}
          >
            Reveal
          </button>
          <button
            type="button"
            className={cn(
              'rounded px-2.5 py-1 text-xs font-medium transition-colors',
              mode === 'answer'
                ? 'bg-background text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground',
            )}
            onClick={() => setMode('answer')}
          >
            Answer
          </button>
        </div>
      </div>

      <p className="mt-3 text-base font-medium text-foreground">
        {pad.question}
      </p>

      {mode === 'reveal' ? (
        <>
          {revealed ? (
            <div className="mt-3 rounded-md border border-border bg-background/80 px-3 py-2 text-sm text-foreground">
              {pad.answer}
            </div>
          ) : null}
          <div className="mt-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setRevealed((current) => !current)}
            >
              {revealed ? 'Hide answer' : 'Reveal answer'}
            </Button>
          </div>
        </>
      ) : (
        <div className="mt-3 space-y-2">
          <Textarea
            value={typedAnswer}
            onChange={(event) => handleAnswerChange(event.target.value)}
            placeholder={
              onTranscribe && spokenAnswerAccess !== 'locked'
                ? 'Type or speak your answer'
                : 'Type your answer'
            }
            rows={3}
            maxLength={SCRATCH_PAD_ANSWER_MAX_LENGTH}
            className="min-h-[72px] resize-y text-sm"
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={
                busy || speaking || answerTooLong || !typedAnswer.trim()
              }
              onClick={() => {
                void handleCheck();
              }}
            >
              {isChecking ? 'Checking…' : 'Check'}
            </Button>
            {onTranscribe ? (
              <SpokenAnswerControls
                access={spokenAnswerAccess}
                state={spokenAnswer.state}
                controller={spokenAnswer.controller}
                disabled={busy}
              />
            ) : null}
            {checkResult ? (
              <p className="text-sm text-foreground">
                Score:{' '}
                <span className="font-semibold">{checkResult.score}</span>
                /10
              </p>
            ) : null}
            {checkResult?.hint ? (
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      className="inline-flex items-center rounded-full border border-border bg-background px-2.5 py-0.5 text-xs font-medium text-foreground"
                    >
                      Hint
                    </button>
                  </TooltipTrigger>
                  <TooltipContent className="max-w-sm text-sm">
                    {checkResult.hint}
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            ) : null}
            {checkResult?.note?.status === 'saved' ? (
              <Link
                to={`/note/${checkResult.note.noteId}`}
                state={{ fromSource: true }}
                className="text-sm text-primary underline-offset-4 hover:underline"
              >
                Saved to Notes
              </Link>
            ) : null}
          </div>
          {answerTooLong ? (
            <p className="text-sm text-destructive" role="alert">
              Your answer is over{' '}
              {SCRATCH_PAD_ANSWER_MAX_LENGTH.toLocaleString()} characters.
              Shorten it to check it.
            </p>
          ) : null}
        </div>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        {onRegenerate ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy || speaking}
            className="gap-2"
            onClick={() => {
              void handleRegenerate();
            }}
          >
            <RefreshCw
              size={14}
              className={cn(isRegenerating && 'animate-spin')}
            />
            Generate a different question
          </Button>
        ) : null}
        {onClearMemory ? (
          <span className="inline-flex items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy || memoryCount === 0}
              className="gap-2"
              onClick={() => {
                void handleClearMemory();
              }}
            >
              <RotateCcw
                size={14}
                className={cn(isClearing && 'animate-spin')}
              />
              Reset
            </Button>
            {memoryCount > 0 ? (
              <Badge variant="secondary" title="Questions kept in memory">
                {memoryCount}
              </Badge>
            ) : null}
          </span>
        ) : null}
      </div>
      {unsavedAttempts.length ? (
        <div className="mt-2 flex flex-wrap items-center gap-2" role="alert">
          <p className="text-sm text-destructive">
            {unsavedAttempts.length === 1
              ? 'Your answer was graded but not saved to Notes.'
              : `${unsavedAttempts.length} graded answers were not saved to Notes.`}
          </p>
          {onSaveAnswer ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isSaving}
              onClick={() => {
                void handleRetrySave();
              }}
            >
              {isSaving ? 'Saving…' : 'Save again'}
            </Button>
          ) : null}
        </div>
      ) : null}
      {errorMessage ? (
        <p className="mt-2 text-sm text-destructive">{errorMessage}</p>
      ) : null}
    </div>
  );
}
