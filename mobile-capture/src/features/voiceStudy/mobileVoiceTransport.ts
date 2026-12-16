import {
  getRecordingPermissionsAsync,
  requestRecordingPermissionsAsync,
} from 'expo-audio';
import { AppState, Platform } from 'react-native';
import type { DailyCall } from '@daily-co/react-native-daily-js';
import type {
  IVoiceTransport,
  VoiceEventListener,
} from '@studyforge/client-data/voice-study/voiceStudyController';

class VoicePermissionError extends Error {}

let pendingRoomCleanup: Promise<void> | undefined;

function waitForForeground(): Promise<boolean> {
  if (AppState.currentState === 'active') return Promise.resolve(true);
  return new Promise((resolve) => {
    const finish = (active: boolean) => {
      clearTimeout(timeout);
      subscription.remove();
      resolve(active);
    };
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') finish(true);
    });
    const timeout = setTimeout(() => finish(false), 3000);
  });
}

export function createMobileVoiceTransport(
  emit: VoiceEventListener,
  onPermissionPrompt?: (active: boolean) => void,
): IVoiceTransport {
  let sdk: typeof import('@daily-co/react-native-daily-js').default | undefined;
  let room: DailyCall | undefined;
  let closed = false;
  let joined = false;
  let assistantAudio = false;
  let audioReady = false;

  function signalAudioReady() {
    if (!room || closed || !joined || !assistantAudio || audioReady) return;
    try {
      // Vapi waits for this message before playing assistant audio.
      room.sendAppMessage('playable');
      audioReady = true;
      emit({ type: 'audio-ready' });
    } catch {
      emit({ type: 'connection-lost' });
    }
  }

  return {
    async prepare() {
      if (Platform.OS !== 'ios' && Platform.OS !== 'android') {
        throw new VoicePermissionError(
          'Open the StudyForge mobile app to use Voice Study.',
        );
      }
      let permission = await getRecordingPermissionsAsync();
      if (!permission.granted && permission.canAskAgain && !closed) {
        onPermissionPrompt?.(true);
        try {
          permission = await requestRecordingPermissionsAsync();
          if (permission.granted && !closed && !(await waitForForeground())) {
            throw new VoicePermissionError(
              'Bring StudyForge to the foreground, then try again.',
            );
          }
        } finally {
          onPermissionPrompt?.(false);
        }
      }
      if (!permission.granted) {
        throw new VoicePermissionError(
          'Allow microphone access in your device settings, then try again.',
        );
      }
      if (closed) return;
      const { default: Daily } = await import(
        '@daily-co/react-native-daily-js'
      );
      sdk = Daily;
      // Retrying can overlap the previous call's asynchronous native teardown.
      await pendingRoomCleanup;
    },
    async join(session) {
      if (closed || !sdk) return;
      const call = sdk.createCallObject({
        videoSource: false,
        // The reader ends calls in the background. Daily's ongoing-call
        // notification would prompt for an extra permission during the join.
        reactNativeConfig: {
          androidInCallNotification: { disableForCustomOverride: true },
        },
      });
      room = call;
      // Speaker routing lets the learner keep reading during the audio-only call.
      call.setNativeInCallAudioMode('video');
      call.on('track-started', (event) => {
        if (
          event?.track.kind !== 'audio' ||
          event.participant?.local ||
          event.participant?.user_name !== 'Vapi Speaker'
        )
          return;
        assistantAudio = true;
        signalAudioReady();
      });
      call.on('app-message', (event) => {
        if (closed || typeof event?.data !== 'string') return;
        let message: unknown;
        try {
          message = JSON.parse(event.data);
        } catch {
          return; // Vapi also sends plain-text transport messages.
        }
        if (
          typeof message === 'object' &&
          message !== null &&
          'type' in message &&
          message.type === 'speech-update' &&
          'role' in message &&
          message.role === 'assistant' &&
          'status' in message &&
          (message.status === 'started' || message.status === 'stopped')
        ) {
          emit({ type: 'speaking', speaking: message.status === 'started' });
        } else {
          emit({ type: 'message', message });
        }
      });
      call.on('left-meeting', () => emit({ type: 'ended' }));
      call.on('error', (event) => {
        emit({
          type:
            event?.errorMsg === 'Meeting has ended'
              ? 'ended'
              : 'connection-lost',
        });
      });
      await call.join({
        url: session.joinUrl,
        ...(session.meetingToken && { token: session.meetingToken }),
        startVideoOff: true,
        startAudioOff: false,
      });
      if (closed) return;
      joined = true;
      signalAudioReady();
    },
    setMuted: (muted) => {
      room?.setLocalAudio(!muted);
    },
    send: (message) => {
      room?.sendAppMessage(JSON.stringify(message));
    },
    close() {
      if (closed) return;
      closed = true;
      if (room) {
        // Destroy leaves the room and releases its media and event listeners.
        const call = room;
        room = undefined;
        pendingRoomCleanup = Promise.resolve()
          .then(() => call.destroy())
          .catch(() => undefined);
      }
    },
  };
}

export function describeMobileVoiceSetupError(error: unknown): string {
  if (error instanceof VoicePermissionError) return error.message;
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string' &&
    error.code.startsWith('functions/') &&
    'message' in error &&
    typeof error.message === 'string' &&
    error.message
  )
    return error.message;
  return 'Couldn’t connect to Voice Study. Check your microphone and connection, then try again.';
}
