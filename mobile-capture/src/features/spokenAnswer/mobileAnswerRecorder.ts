import {
  AudioModule,
  AudioQuality,
  IOSOutputFormat,
  setAudioModeAsync,
  type AudioRecorder,
  type RecordingOptions,
} from 'expo-audio';
import { File } from 'expo-file-system';
import type {
  ISpokenAnswerClip,
  ISpokenAnswerRecorder,
} from '@studyforge/client-data/scratch-pad/spokenAnswerController';
import {
  ensureMicrophonePermission,
  MicrophonePermissionError,
} from '../../lib/audio/microphonePermission';

/** Clear speech in one channel, at about 1 MB for two minutes. */
const RECORDING_OPTIONS: RecordingOptions = {
  extension: '.m4a',
  sampleRate: 44_100,
  numberOfChannels: 1,
  bitRate: 64_000,
  android: { outputFormat: 'mpeg4', audioEncoder: 'aac' },
  ios: {
    outputFormat: IOSOutputFormat.MPEG4AAC,
    audioQuality: AudioQuality.MEDIUM,
  },
  web: {},
};

/** Outside a recording, audio plays as narration expects it to. */
function setRecordingMode(allowsRecording: boolean): Promise<void> {
  return setAudioModeAsync({
    allowsRecording,
    playsInSilentMode: true,
    shouldPlayInBackground: !allowsRecording,
    interruptionMode: 'doNotMix',
  });
}

/**
 * Settles once the last recorder has let go of the audio session. Closing the
 * session stops every recorder, so the next one must not start before that.
 */
let sessionFree: Promise<void> = Promise.resolve();

export function createMobileAnswerRecorder(
  onPermissionPrompt: (active: boolean) => void,
): ISpokenAnswerRecorder {
  let recorder: AudioRecorder | undefined;
  let file: File | undefined;
  let starting: Promise<void> = Promise.resolve();
  let closing: Promise<void> | undefined;
  let sessionOpen = false;
  let recording = false;
  let cancelled = false;

  const closeSession = async (): Promise<void> => {
    try {
      if (recording) await recorder?.stop();
    } finally {
      // Remembered even when stopping failed, so the file is always deleted.
      const uri = recorder?.uri;
      if (uri) file = new File(uri);
      recorder?.release();
      if (sessionOpen) await setRecordingMode(false).catch(() => undefined);
    }
  };

  /** Stops and hands the audio session back, once. The file remains. */
  const close = () => {
    closing ??= closeSession();
    return closing;
  };

  const deleteFile = () => {
    try {
      if (file?.exists) file.delete();
    } catch {
      // The system clears the cache folder; the answer matters more.
    }
    file = undefined;
  };

  const begin = async () => {
    await sessionFree;
    await ensureMicrophonePermission({
      isClosed: () => cancelled,
      onPrompt: onPermissionPrompt,
    });
    if (cancelled) return;
    sessionOpen = true;
    await setRecordingMode(true);
    const next = new AudioModule.AudioRecorder(RECORDING_OPTIONS);
    recorder = next;
    await next.prepareToRecordAsync(RECORDING_OPTIONS);
    if (cancelled) return;
    next.record();
    recording = true;
  };

  return {
    start() {
      starting = begin();
      return starting;
    },
    async stop(): Promise<ISpokenAnswerClip | null> {
      const closed = close();
      sessionFree = closed.catch(() => undefined);
      try {
        await closed;
        if (!file?.exists || !file.size) return null;
        return { mimeType: 'audio/m4a', audioBase64: await file.base64() };
      } finally {
        deleteFile();
      }
    },
    cancel() {
      cancelled = true;
      sessionFree = starting
        .catch(() => undefined)
        .then(close)
        .catch(() => undefined)
        .then(deleteFile);
      return sessionFree;
    },
  };
}

export function describeMobileRecorderError(error: unknown): string {
  return error instanceof MicrophonePermissionError
    ? error.message
    : 'Couldn’t record your answer. Try again.';
}
