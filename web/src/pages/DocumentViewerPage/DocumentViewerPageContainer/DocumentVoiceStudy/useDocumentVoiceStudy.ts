import { useCallback, useEffect, useRef, useState } from 'react';
import type Vapi from '@vapi-ai/web';
import { useStartDocumentVoiceMutation } from '../../../../store/api/DocumentVoice/DocumentVoiceApi';

type VoiceStatus = 'idle' | 'connecting' | 'connected' | 'ended';

interface IVoiceCall {
  microphone?: MediaStreamTrack;
  client?: Vapi;
}

interface IVoiceCaption {
  role: 'user' | 'assistant';
  transcript: string;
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
  const [error, setError] = useState<string | null>(null);

  const releaseCall = useCallback(() => {
    const call = activeCall.current;
    activeCall.current = null;
    call?.microphone?.stop();
    void call?.client?.stop().catch(() => undefined);
  }, []);

  const handleEnd = useCallback(() => {
    releaseCall();
    setSpeaking(false);
    setMuted(false);
    setStatus('ended');
  }, [releaseCall]);

  useEffect(() => {
    window.addEventListener('pagehide', handleEnd);
    return () => {
      window.removeEventListener('pagehide', handleEnd);
      releaseCall();
    };
  }, [handleEnd, releaseCall]);

  const handleStart = async () => {
    if (activeCall.current) return;
    setCaption(null);
    setPartialDocument(false);
    setError(null);

    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('ended');
      setError('Voice Study needs a browser with microphone access.');
      return;
    }

    const call: IVoiceCall = {};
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
      client.on('call-end', () => {
        if (!isCurrent()) return;
        activeCall.current = null;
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
        const nextCaption = readFinalCaption(message);
        if (nextCaption) setCaption(nextCaption);
      });
      client.on('error', () => {
        if (!isCurrent()) return;
        handleEnd();
        setError('The voice connection was interrupted. Try again.');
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

  return {
    status,
    speaking,
    muted,
    caption,
    partialDocument,
    error,
    handleStart,
    handleEnd,
    handleToggleMute,
  };
}
