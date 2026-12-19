import type { SpokenAnswerMimeType } from '@shared-types';
import type {
  ISpokenAnswerClip,
  ISpokenAnswerRecorder,
} from '@studyforge/client-data/scratch-pad/spokenAnswerController';

/** What to ask the browser for, and the type the server knows it by. */
const RECORDING_FORMATS: ReadonlyArray<{
  browserType: string;
  mimeType: SpokenAnswerMimeType;
}> = [
  { browserType: 'audio/webm;codecs=opus', mimeType: 'audio/webm' },
  { browserType: 'audio/ogg;codecs=opus', mimeType: 'audio/ogg' },
  { browserType: 'audio/mp4', mimeType: 'audio/m4a' }, // Safari
];

/** Clear speech, at about 700 KB for two minutes. */
const AUDIO_BITS_PER_SECOND = 48_000;

async function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = typeof reader.result === 'string' ? reader.result : '';
      resolve(url.slice(url.indexOf(',') + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export function createBrowserAnswerRecorder(): ISpokenAnswerRecorder {
  const chunks: Blob[] = [];
  let stream: MediaStream | undefined;
  let recorder: MediaRecorder | undefined;
  let mimeType: SpokenAnswerMimeType | undefined;
  let cancelled = false;

  const releaseMicrophone = () => {
    stream?.getTracks().forEach((track) => track.stop());
    stream = undefined;
  };

  return {
    async start() {
      const format =
        typeof MediaRecorder === 'undefined'
          ? undefined
          : RECORDING_FORMATS.find(({ browserType }) =>
              MediaRecorder.isTypeSupported(browserType),
            );
      if (!format || !navigator.mediaDevices?.getUserMedia) {
        throw new DOMException('Cannot record audio', 'NotSupportedError');
      }
      mimeType = format.mimeType;
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      // The learner can cancel while the browser asks for permission.
      if (cancelled) {
        releaseMicrophone();
        return;
      }
      recorder = new MediaRecorder(stream, {
        mimeType: format.browserType,
        audioBitsPerSecond: AUDIO_BITS_PER_SECOND,
      });
      recorder.ondataavailable = ({ data }) => {
        if (data.size > 0) chunks.push(data);
      };
      recorder.start();
    },
    async stop(): Promise<ISpokenAnswerClip | null> {
      const active = recorder;
      // Already inactive when the microphone was unplugged; keep what it caught.
      if (active && active.state !== 'inactive') {
        await new Promise<void>((resolve) => {
          active.addEventListener('stop', () => resolve(), { once: true });
          active.stop();
        });
      }
      releaseMicrophone();
      if (!mimeType || chunks.length === 0) return null;
      return { mimeType, audioBase64: await toBase64(new Blob(chunks)) };
    },
    async cancel() {
      cancelled = true;
      if (recorder && recorder.state !== 'inactive') recorder.stop();
      releaseMicrophone();
      chunks.length = 0;
    },
  };
}

export function describeBrowserRecorderError(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === 'NotSupportedError') {
      return 'This browser can’t record your voice. You can still type your answer.';
    }
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
      return 'Allow microphone access in the browser, then try again.';
    }
    if (error.name === 'NotFoundError' || error.name === 'NotReadableError') {
      return 'The microphone is unavailable. Check your audio settings and try again.';
    }
  }
  return 'Couldn’t record your answer. Try again.';
}
