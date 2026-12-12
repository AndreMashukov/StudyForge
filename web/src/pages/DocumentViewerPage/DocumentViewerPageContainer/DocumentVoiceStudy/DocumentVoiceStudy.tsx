import { useState } from 'react';
import { Mic, MicOff, PhoneOff } from 'lucide-react';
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

interface IDocumentVoiceStudy {
  documentId: string;
  title: string;
}

export const DocumentVoiceStudy = ({
  documentId,
  title,
}: IDocumentVoiceStudy) => {
  const [open, setOpen] = useState(false);
  const voice = useDocumentVoiceStudy(documentId);
  const isConnecting = voice.status === 'connecting';
  const isConnected = voice.status === 'connected';

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (nextOpen) void voice.handleStart();
    else voice.handleEnd();
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="gap-2">
          <Mic size={16} aria-hidden="true" />
          Talk
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-md gap-5" aria-label="Voice Study">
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
                    : 'Conversation ended'}
            </div>
          )}
          {isConnected && !voice.caption ? (
            <p className="text-sm text-muted-foreground">
              Ask about this document in English, or say “Quiz me.”
            </p>
          ) : null}
          {voice.partialDocument ? (
            <p className="text-sm text-muted-foreground">
              Voice Study can cover the beginning of this long document.
            </p>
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
          <p className="text-xs text-muted-foreground">
            Vapi processes your microphone audio and document text during the
            conversation.
          </p>
        </div>
        <DialogFooter className="gap-2">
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
