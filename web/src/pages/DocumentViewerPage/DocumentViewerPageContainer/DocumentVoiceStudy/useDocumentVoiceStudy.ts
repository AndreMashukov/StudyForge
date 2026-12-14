import { useCallback, useEffect, useRef, useState } from 'react';
import type Vapi from '@vapi-ai/web';
import type { DocumentVoiceQuizAnswer } from '@shared-types';
import { useStartDocumentVoiceMutation } from '../../../../store/api/DocumentVoice/DocumentVoiceApi';
import {
  describeVoiceCallEnd,
  isClosedVoiceRoomError,
  readVoiceCallEnd,
} from './voiceCallEnd';
import { readVoiceQuizEvents } from './voiceQuizEvents';

type VoiceStatus = 'idle' | 'connecting' | 'connected' | 'ended';

const OFFLINE_GRACE_MS = 5000;

interface IVoiceCall {
  joined: boolean;
  microphone?: MediaStreamTrack;
  client?: Vapi;
  offlineTimer?: number;
}

interface IVoiceCaption {
  role: 'user' | 'assistant';
  transcript: string;
}

function clearOfflineTimer(call: IVoiceCall | null) {
  if (call?.offlineTimer === undefined) return;
  window.clearTimeout(call.offlineTimer);
  call.offlineTimer = undefined;
}

function readFinalCaption(message: unknown): IVoiceCaption | null {
  if (
    typeof message !== 'object' ||
    message === null ||
    !('type' in message) ||
    message.type !== 'transcript' ||
    !('transcriptType' in message) ||
    message.transcriptType !== 'final' ||
    !('role' in message) ||
    (message.role !== 'user' && message.role !== 'assistant') ||
    !('transcript' in message) ||
    typeof message.transcript !== 'string' ||
    !message.transcript.trim()
  ) {
    return null;
  }
  return { role: message.role, transcript: message.transcript };
}

function readConnectError(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
      return 'Allow microphone access in the browser, then try again.';
    }
    if (error.name === 'NotFoundError' || error.name === 'NotReadableError') {
      return 'The microphone is unavailable. Check your audio settings and try again.';
    }
  }
  if (
    typeof error === 'object' &&
    error !== null &&
    'data' in error &&
    typeof error.data === 'object' &&
    error.data !== null &&
    'message' in error.data &&
    typeof error.data.message === 'string'
  ) {
    return error.data.message;
  }
  return 'Couldn’t connect to Voice Study. Try again.';
}

export function useDocumentVoiceStudy(documentId: string) {
  const [startSession] = useStartDocumentVoiceMutation({
    selectFromResult: () => ({}),
  });
  const activeCall = useRef<IVoiceCall | null>(null);
  const [status, setStatus] = useState<VoiceStatus>('idle');
  const [speaking, setSpeaking] = useState(false);
  const [muted, setMuted] = useState(false);
  const [caption, setCaption] = useState<IVoiceCaption | null>(null);
  const [partialDocument, setPartialDocument] = useState(false);
  const [quizEnabled, setQuizEnabled] = useState(false);
  const [quizAnswers, setQuizAnswers] = useState<
    DocumentVoiceQuizAnswer[] | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const [endNotice, setEndNotice] = useState<string | null>(null);

  const releaseCall = useCallback(() => {
    const call = activeCall.current;
    activeCall.current = null;
    clearOfflineTimer(call);
    call?.microphone?.stop();
    void call?.client?.stop().catch(() => undefined);
  }, []);

  const handleEnd = useCallback(() => {
    releaseCall();
    setSpeaking(false);
    setMuted(false);
    setStatus('ended');
  }, [releaseCall]);

  const handleConnectionLost = useCallback(() => {
    if (!activeCall.current) return;
    handleEnd();
    setError('The voice connection was interrupted. Try again.');
  }, [handleEnd]);

  useEffect(() => {
    const handleOffline = () => {
      const call = activeCall.current;
      if (!call?.joined || call.offlineTimer !== undefined) return;

      call.offlineTimer = window.setTimeout(() => {
        call.offlineTimer = undefined;
        if (activeCall.current === call) handleConnectionLost();
      }, OFFLINE_GRACE_MS);
    };
    const handleOnline = () => clearOfflineTimer(activeCall.current);

    window.addEventListener('pagehide', handleEnd);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('pagehide', handleEnd);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
      releaseCall();
    };
  }, [handleConnectionLost, handleEnd, releaseCall]);

  const handleStart = async () => {
    if (activeCall.current) return;
    setCaption(null);
    setPartialDocument(false);
    setQuizEnabled(false);
    setQuizAnswers(null);
    setError(null);
    setEndNotice(null);

    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('ended');
      setError('Voice Study needs a browser with microphone access.');
      return;
    }

    const call: IVoiceCall = { joined: false };
    activeCall.current = call;
    const isCurrent = () => activeCall.current === call;
    setStatus('connecting');
    setSpeaking(false);
    setMuted(false);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const microphone = stream.getAudioTracks()[0];
      if (!isCurrent() || !microphone) {
        stream.getTracks().forEach((track) => track.stop());
        if (isCurrent()) {
          throw new DOMException('No microphone track', 'NotFoundError');
        }
        return;
      }
      call.microphone = microphone;

      const { default: VapiClient } = await import('@vapi-ai/web');
      if (!isCurrent()) return;
      const request = startSession({ documentId });
      const session = await request.unwrap().finally(request.reset);
      if (!isCurrent()) return;
      setPartialDocument(session.partialDocument);

      // Joining an existing room uses its URL and never calls Vapi's creation API.
      const client = new VapiClient('', undefined, undefined, {
        audioSource: microphone,
      });
      call.client = client;
      let endedDuringJoin = false;
      // The room can be joined before the assistant's media is ready for commands.
      client.on('audio', () => {
        if (isCurrent()) setQuizEnabled(session.quizEnabled === true);
      });
      client.on('call-end', () => {
        if (!isCurrent()) return;
        if (!call.joined) {
          // Failed joins can emit call-end during SDK cleanup before the error is thrown.
          endedDuringJoin = true;
          return;
        }
        activeCall.current = null;
        clearOfflineTimer(call);
        microphone.stop();
        setSpeaking(false);
        setMuted(false);
        setStatus('ended');
      });
      client.on('speech-start', () => {
        if (isCurrent()) setSpeaking(true);
      });
      client.on('speech-end', () => {
        if (isCurrent()) setSpeaking(false);
      });
      client.on('message', (message: unknown) => {
        if (!isCurrent()) return;
        const ending = readVoiceCallEnd(message);
        if (ending) {
          // The SDK synthesizes customer-ended-call during cleanup, including failed joins.
          if (
            !call.joined &&
            (!ending.reason || ending.reason === 'customer-ended-call')
          )
            return;
          const feedback = describeVoiceCallEnd(ending.reason);
          handleEnd();
          setEndNotice(feedback.notice ?? null);
          setError(feedback.error ?? null);
          return;
        }
        const nextCaption = readFinalCaption(message);
        if (nextCaption) setCaption(nextCaption);
        for (const { answers } of readVoiceQuizEvents(message)) {
          setQuizAnswers((current) => {
            const previous = current ?? [];
            const additions = answers.filter((answer) =>
              previous.every(
                (item) => item.questionNumber !== answer.questionNumber,
              ),
            );
            if (!additions.length) return previous;
            return [...previous, ...additions].sort(
              (left, right) => left.questionNumber - right.questionNumber,
            );
          });
        }
      });
      client.on('error', (failure: unknown) => {
        if (!isCurrent() || !call.joined) return;
        if (isClosedVoiceRoomError(failure)) handleEnd();
        else handleConnectionLost();
      });

      await client.reconnect(
        {
          id: session.callId,
          webCallUrl: session.joinUrl,
          ...(session.meetingToken && {
            transport: { callToken: session.meetingToken },
          }),
        },
        { clientSideNoiseCancellationEnabled: false },
      );
      if (isCurrent()) {
        if (endedDuringJoin) throw new Error('Voice room closed during setup');
        call.joined = true;
        setStatus('connected');
      } else {
        // A late join can finish after the learner closes the dialog.
        await client.stop();
      }
    } catch (failure) {
      if (!isCurrent()) return;
      handleEnd();
      setError(readConnectError(failure));
    }
  };

  const handleToggleMute = () => {
    const client = activeCall.current?.client;
    if (!client) return;
    const nextMuted = !client.isMuted();
    client.setMuted(nextMuted);
    setMuted(nextMuted);
  };

  const handleStartQuiz = () => {
    const client = activeCall.current?.client;
    if (!client || status !== 'connected' || !quizEnabled || quizAnswers)
      return;
    try {
      client.send({
        type: 'add-message',
        message: { role: 'user', content: 'Quiz me.' },
        triggerResponseEnabled: true,
      });
      setQuizAnswers((current) => current ?? []);
    } catch {
      handleConnectionLost();
    }
  };

  return {
    status,
    speaking,
    muted,
    caption,
    partialDocument,
    quizEnabled,
    quizAnswers,
    error,
    endNotice,
    handleStart,
    handleEnd,
    handleStartQuiz,
    handleToggleMute,
  };
}
