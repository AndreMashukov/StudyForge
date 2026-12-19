import {
  SPOKEN_ANSWER_MAX_SECONDS,
  type SpokenAnswerMimeType,
} from '@shared-types';

/** A finished recording. It lives in memory only, until it is written down. */
export interface ISpokenAnswerClip {
  audioBase64: string;
  mimeType: SpokenAnswerMimeType;
}

/** One recording on this platform. Each recorder is used once. */
export interface ISpokenAnswerRecorder {
  /** Asks for the microphone if needed. Resolves once it is recording. */
  start(): Promise<void>;
  /** Releases the microphone. Null when nothing was captured. */
  stop(): Promise<ISpokenAnswerClip | null>;
  /**
   * Discards the recording. Safe at any point. Resolves when the microphone and
   * the audio session are free.
   */
  cancel(): Promise<void>;
}

export interface ISpokenAnswerFailure {
  message: string;
  /** Whether sending the same recording again could work. */
  canRetry: boolean;
}

interface ISpokenAnswerDependencies {
  createRecorder: () => ISpokenAnswerRecorder;
  transcribe: (clip: ISpokenAnswerClip) => Promise<string>;
  onText: (text: string) => void;
  describeRecorderError: (error: unknown) => string;
  describeTranscribeError: (error: unknown) => ISpokenAnswerFailure;
}

export interface ISpokenAnswerState {
  status: 'idle' | 'starting' | 'recording' | 'transcribing';
  seconds: number;
  failure: ISpokenAnswerFailure | null;
}

const IDLE: ISpokenAnswerState = {
  status: 'idle',
  seconds: 0,
  failure: null,
};

const NO_SPEECH: ISpokenAnswerFailure = {
  message: 'We didn’t catch any speech. Try speaking again.',
  canRetry: false,
};

/** The pad using the microphone. A page has many pads but one microphone. */
let microphoneOwner: { release: () => Promise<void> } | undefined;

/** Settles once every cancelled recorder has let go of the microphone. */
let cancellations: Promise<unknown> = Promise.resolve();

function cancelRecorder(recorder: ISpokenAnswerRecorder): void {
  cancellations = Promise.allSettled([cancellations, recorder.cancel()]);
}

/**
 * Ends a recording in progress and keeps what was said. Call it before anything
 * else on the page takes over audio. Resolves when the microphone is free.
 */
export async function releaseSpokenAnswerMicrophone(): Promise<void> {
  await microphoneOwner?.release();
  await cancellations;
}

export function createSpokenAnswerController(deps: ISpokenAnswerDependencies) {
  let state = IDLE;
  /** Replaced whenever earlier async work must no longer have an effect. */
  let session = {};
  let recorder: ISpokenAnswerRecorder | undefined;
  let clip: ISpokenAnswerClip | undefined;
  let ticker: ReturnType<typeof setInterval> | undefined;
  /** Set while the recorder is stopping and still holds the microphone. */
  let finishing: Promise<void> | undefined;
  const listeners = new Set<() => void>();

  const update = (next: ISpokenAnswerState) => {
    state = next;
    for (const notify of listeners) notify();
  };
  const fail = (failure: ISpokenAnswerFailure) => update({ ...IDLE, failure });

  const releaseMicrophone = () => {
    clearInterval(ticker);
    ticker = undefined;
    recorder = undefined;
    if (microphoneOwner === owner) microphoneOwner = undefined;
  };

  /** Drops everything, including a recording or a transcript on its way. */
  const reset = () => {
    session = {};
    clip = undefined;
    if (recorder) cancelRecorder(recorder);
    releaseMicrophone();
    if (state !== IDLE) update(IDLE);
  };

  const transcribe = async () => {
    if (!clip) return;
    const current = session;
    update({ ...IDLE, status: 'transcribing' });
    try {
      const text = (await deps.transcribe(clip)).trim();
      if (session !== current) return;
      clip = undefined;
      if (!text) {
        fail(NO_SPEECH);
        return;
      }
      update(IDLE);
      deps.onText(text);
    } catch (error) {
      if (session !== current) return;
      const failure = deps.describeTranscribeError(error);
      if (!failure.canRetry) clip = undefined;
      fail(failure);
    }
  };

  const stopRecorder = async () => {
    const active = recorder;
    if (state.status !== 'recording' || !active) return;
    const current = session;
    clearInterval(ticker);
    update({ ...IDLE, status: 'transcribing' });
    try {
      const recorded = await active.stop();
      if (session !== current) return;
      releaseMicrophone();
      if (!recorded) {
        fail(NO_SPEECH);
        return;
      }
      clip = recorded;
      void transcribe();
    } catch (error) {
      if (session !== current) return;
      cancelRecorder(active);
      releaseMicrophone();
      fail({ message: deps.describeRecorderError(error), canRetry: false });
    }
  };

  /** Ends the recording. Resolves when the microphone is free. */
  const finishRecording = () => {
    finishing ??= stopRecorder().finally(() => {
      finishing = undefined;
    });
    return finishing;
  };

  const owner = {
    release: async () => {
      if (state.status === 'starting') reset();
      else await finishRecording();
    },
  };

  const start = async () => {
    if (state.status !== 'idle') return;
    const current = (session = {});
    clip = undefined;
    update({ ...IDLE, status: 'starting' });

    // Another pad keeps what was said so far and writes it down.
    const previousOwner = microphoneOwner;
    microphoneOwner = owner;
    await previousOwner?.release();
    await cancellations;
    if (session !== current) return;

    const next = deps.createRecorder();
    recorder = next;
    try {
      await next.start();
      if (session !== current) return;
      const startedAt = Date.now();
      update({ ...IDLE, status: 'recording' });
      ticker = setInterval(() => {
        const seconds = Math.floor((Date.now() - startedAt) / 1000);
        if (seconds >= SPOKEN_ANSWER_MAX_SECONDS) void finishRecording();
        else update({ ...state, seconds });
      }, 1000);
    } catch (error) {
      if (session !== current) return;
      cancelRecorder(next);
      releaseMicrophone();
      fail({ message: deps.describeRecorderError(error), canRetry: false });
    }
  };

  return {
    start,
    /** Ends the recording and writes it down. Before it starts, cancels it. */
    stop: () => void owner.release(),
    retry: () => {
      if (state.status === 'idle') void transcribe();
    },
    reset,
    getState: () => state,
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
  };
}

export type SpokenAnswerController = ReturnType<
  typeof createSpokenAnswerController
>;

/** Adds spoken words after what is already in the answer box. */
export function appendSpokenText(current: string, spoken: string): string {
  if (!current.trim()) return spoken;
  return /\s$/.test(current) ? current + spoken : `${current} ${spoken}`;
}

/** Elapsed recording time, such as "0:07". */
export function formatSpokenAnswerTime(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
