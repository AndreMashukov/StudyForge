import { useId, useRef, useState, type RefObject } from 'react';
import { Mic, MicOff, PhoneOff } from 'lucide-react';
import {
  DOCUMENT_VOICE_MAX_DURATION_SECONDS,
  DOCUMENT_VOICE_QUIZ_LENGTH,
} from '@shared-types';
import { Button } from '../../../../components/ui/Button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '../../../../components/ui/Dialog';
import { Spinner } from '../../../../components/ui/Spinner';
import { useDocumentVoiceStudy } from './useDocumentVoiceStudy';
import { VoiceQuizRecap } from './VoiceQuizRecap';

interface IDocumentVoiceStudy {
  documentId: string;
  title: string;
  contentRef?: RefObject<HTMLDivElement | null>;
}

export const DocumentVoiceStudy = ({
  documentId,
  title,
  contentRef,
}: IDocumentVoiceStudy) => {
  const [open, setOpen] = useState(false);
  const transcriptNoticeId = useId();
  const reviewTarget = useRef<HTMLElement | null>(null);
  const voice = useDocumentVoiceStudy(documentId);
  const isConnecting = voice.status === 'connecting';
  const isConnected = voice.status === 'connected';
  const quizAnswers = voice.quizAnswers ?? [];
  const quizComplete = quizAnswers.length === DOCUMENT_VOICE_QUIZ_LENGTH;

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (nextOpen) void voice.handleStart();
    else voice.handleEnd();
  };

  const handleReviewSection = (section: HTMLElement) => {
    reviewTarget.current = section;
    handleOpenChange(false);
  };

  const handleCloseAutoFocus = (event: Event) => {
    const section = reviewTarget.current;
    reviewTarget.current = null;
    if (!section?.isConnected) return;
    event.preventDefault();
    section.tabIndex = -1;
    section.focus({ preventScroll: true });
    section.scrollIntoView({ block: 'center' });
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <div className="flex flex-wrap items-center gap-2">
        <DialogTrigger asChild>
          <Button type="button" variant="outline" size="sm" className="gap-2" aria-describedby={transcriptNoticeId}>
            <Mic size={16} aria-hidden="true" />
            Talk
          </Button>
        </DialogTrigger>
        <p id={transcriptNoticeId} className="text-xs text-muted-foreground">Your transcript is saved to Notes after the call.</p>
      </div>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] max-w-md gap-5 overflow-y-auto"
        aria-label="Voice Study"
        onCloseAutoFocus={handleCloseAutoFocus}
      >
        <DialogHeader className="pr-5">
          <DialogTitle>Voice Study</DialogTitle>
          <DialogDescription className="break-words">{title}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {voice.error ? (
            <p role="alert" className="text-sm text-destructive">
              {voice.error}
            </p>
          ) : (
            <div
              role="status"
              className="flex items-center gap-2 text-sm font-medium"
            >
              {isConnecting ? <Spinner size="xs" /> : null}
              {isConnecting
                ? 'Connecting…'
                : voice.speaking
                  ? 'Voice Study is speaking'
                  : isConnected
                    ? voice.muted
                      ? 'Microphone muted'
                      : 'Listening'
                    : (voice.endNotice ?? 'Conversation ended')}
            </div>
          )}
          {isConnected ? (
            <p className="text-xs text-muted-foreground">
              Voice sessions last up to{' '}
              {DOCUMENT_VOICE_MAX_DURATION_SECONDS / 60} minutes.
            </p>
          ) : null}
          {isConnected && !voice.caption && !voice.quizAnswers ? (
            <p className="text-sm text-muted-foreground">
              Ask about this document in English, or say “Quiz me.”
            </p>
          ) : null}
          {voice.partialDocument ? (
            <p className="text-sm text-muted-foreground">
              Voice Study can cover the beginning of this long document.
            </p>
          ) : null}
          {voice.quizAnswers ? (
            <div aria-live="polite" className="space-y-1 text-sm">
              <p className="font-medium">
                {quizComplete
                  ? 'Quiz complete'
                  : `${quizAnswers.length} of ${DOCUMENT_VOICE_QUIZ_LENGTH} quiz questions complete`}
              </p>
              {isConnected && !quizComplete ? (
                <p className="text-muted-foreground">
                  Answer aloud, or ask for a hint or another try.
                </p>
              ) : null}
            </div>
          ) : null}
          {voice.caption ? (
            <div
              role="log"
              aria-label="Conversation captions"
              className="max-h-40 space-y-1 overflow-auto rounded-lg bg-muted p-3 text-sm"
            >
              <p className="font-medium">
                {voice.caption.role === 'user' ? 'You' : 'Voice Study'}
              </p>
              <p className="break-words">{voice.caption.transcript}</p>
            </div>
          ) : null}
          {quizAnswers.length > 0 &&
          (quizComplete || voice.status === 'ended') ? (
            <VoiceQuizRecap
              answers={quizAnswers}
              documentContent={contentRef?.current ?? null}
              endsCall={isConnected}
              onReviewSection={handleReviewSection}
            />
          ) : null}
          <p className="text-xs text-muted-foreground">
            Vapi processes your microphone audio and document text during the
            conversation.
          </p>
        </div>
        <DialogFooter className="gap-2">
          {isConnected && voice.quizEnabled && !voice.quizAnswers ? (
            <Button
              type="button"
              variant="outline"
              onClick={voice.handleStartQuiz}
            >
              Quiz me
            </Button>
          ) : null}
          {isConnected ? (
            <Button
              type="button"
              variant="outline"
              className="gap-2"
              onClick={voice.handleToggleMute}
            >
              {voice.muted ? (
                <MicOff size={16} aria-hidden="true" />
              ) : (
                <Mic size={16} aria-hidden="true" />
              )}
              {voice.muted ? 'Unmute' : 'Mute'}
            </Button>
          ) : null}
          {isConnecting || isConnected ? (
            <Button type="button" className="gap-2" onClick={voice.handleEnd}>
              <PhoneOff size={16} aria-hidden="true" />
              {isConnecting ? 'Cancel' : 'End conversation'}
            </Button>
          ) : (
            <Button type="button" onClick={() => void voice.handleStart()}>
              {voice.error ? 'Try again' : 'Start again'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
