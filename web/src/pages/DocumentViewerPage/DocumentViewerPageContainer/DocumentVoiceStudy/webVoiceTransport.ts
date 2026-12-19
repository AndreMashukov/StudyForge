import type Vapi from '@vapi-ai/web';
import { releaseSpokenAnswerMicrophone } from '@studyforge/client-data/scratch-pad/spokenAnswerController';
import type {
  IVoiceTransport,
  VoiceEventListener,
} from '@studyforge/client-data/voice-study/voiceStudyController';
import { isClosedVoiceRoomError } from './voiceCallEnd';

export function createWebVoiceTransport(
  emit: VoiceEventListener,
): IVoiceTransport {
  let microphone: MediaStreamTrack | undefined;
  let client: Vapi | undefined;
  let closed = false;
  let roomEnded = false;

  return {
    async prepare() {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new DOMException(
          'Browser microphone unavailable',
          'NotSupportedError',
        );
      }
      await releaseSpokenAnswerMicrophone();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const track = stream.getAudioTracks()[0];
      if (closed || !track) {
        stream.getTracks().forEach((item) => item.stop());
        if (!closed)
          throw new DOMException('No microphone track', 'NotFoundError');
        return;
      }
      microphone = track;
    },
    async join(session) {
      const { default: VapiClient } = await import('@vapi-ai/web');
      if (closed) return;
      const call = new VapiClient('', undefined, undefined, {
        audioSource: microphone,
      });
      client = call;
      call.on('audio', () => emit({ type: 'audio-ready' }));
      call.on('call-end', () => {
        roomEnded = true;
        emit({ type: 'ended' });
      });
      call.on('speech-start', () => emit({ type: 'speaking', speaking: true }));
      call.on('speech-end', () => emit({ type: 'speaking', speaking: false }));
      call.on('message', (message: unknown) =>
        emit({ type: 'message', message }),
      );
      call.on('error', (error: unknown) => {
        emit({
          type: isClosedVoiceRoomError(error) ? 'ended' : 'connection-lost',
        });
      });
      await call.reconnect(
        {
          id: session.callId,
          webCallUrl: session.joinUrl,
          ...(session.meetingToken && {
            transport: { callToken: session.meetingToken },
          }),
        },
        { clientSideNoiseCancellationEnabled: false },
      );
      // An in-flight SDK join can complete after stop().
      if (closed) await call.stop();
    },
    setMuted: (muted) => client?.setMuted(muted),
    send: (message) => client?.send(message),
    close() {
      if (closed) return;
      closed = true;
      microphone?.stop();
      if (!roomEnded) void client?.stop().catch(() => undefined);
    },
  };
}

export function describeWebVoiceSetupError(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === 'NotSupportedError') {
      return 'Voice Study needs a browser with microphone access.';
    }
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
  )
    return error.data.message;

  return 'Couldn’t connect to Voice Study. Try again.';
}
