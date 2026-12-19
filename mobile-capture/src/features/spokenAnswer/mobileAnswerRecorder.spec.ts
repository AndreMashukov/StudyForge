import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  log: [] as string[],
  getPermission: vi.fn(),
  requestPermission: vi.fn(),
  prepare: vi.fn(),
  stop: vi.fn(),
  size: 5,
}));

vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: vi.fn() },
}));
vi.mock('expo-audio', () => ({
  AudioQuality: { MEDIUM: 64 },
  IOSOutputFormat: { MPEG4AAC: 'aac ' },
  getRecordingPermissionsAsync: mocks.getPermission,
  requestRecordingPermissionsAsync: mocks.requestPermission,
  setAudioModeAsync: async ({
    allowsRecording,
  }: {
    allowsRecording: boolean;
  }) => {
    mocks.log.push(allowsRecording ? 'session open' : 'session closed');
  },
  AudioModule: {
    AudioRecorder: class {
      uri = 'file:///cache/answer.m4a';
      prepareToRecordAsync = mocks.prepare;
      record = () => mocks.log.push('record');
      stop = mocks.stop;
      release = () => mocks.log.push('release');
    },
  },
}));
vi.mock('expo-file-system', () => ({
  File: class {
    exists = true;
    size = mocks.size;
    base64 = async () => 'Vk9JQ0U=';
    delete = () => mocks.log.push('delete');
  },
}));

import {
  createMobileAnswerRecorder,
  describeMobileRecorderError,
} from './mobileAnswerRecorder';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(async () => {
  await settle();
  vi.resetAllMocks();
  mocks.log.length = 0;
  mocks.size = 5;
  mocks.getPermission.mockResolvedValue({ granted: true });
  mocks.prepare.mockResolvedValue(undefined);
  mocks.stop.mockResolvedValue(undefined);
});

it('returns the recording, deletes its file and restores playback', async () => {
  const recorder = createMobileAnswerRecorder(vi.fn());
  await recorder.start();
  expect(await recorder.stop()).toEqual({
    mimeType: 'audio/m4a',
    audioBase64: 'Vk9JQ0U=',
  });
  expect(mocks.log).toEqual([
    'session open',
    'record',
    'release',
    'session closed',
    'delete',
  ]);
});

it('returns nothing for an empty recording, and still deletes it', async () => {
  mocks.size = 0;
  const recorder = createMobileAnswerRecorder(vi.fn());
  await recorder.start();
  expect(await recorder.stop()).toBeNull();
  expect(mocks.log).toContain('delete');
});

it('asks for the microphone, and explains a refusal', async () => {
  mocks.getPermission.mockResolvedValue({ granted: false, canAskAgain: true });
  mocks.requestPermission.mockResolvedValue({ granted: false });
  const onPrompt = vi.fn();
  const error: unknown = await createMobileAnswerRecorder(onPrompt)
    .start()
    .catch((reason: unknown) => reason);
  expect(onPrompt.mock.calls).toEqual([[true], [false]]);
  expect(describeMobileRecorderError(error)).toContain('device settings');
  expect(mocks.log).toEqual([]);
});

it('restores playback when recording cannot start', async () => {
  mocks.prepare.mockRejectedValue(new Error('busy'));
  const recorder = createMobileAnswerRecorder(vi.fn());
  await expect(recorder.start()).rejects.toThrow('busy');
  await recorder.cancel();
  expect(mocks.log).toEqual([
    'session open',
    'release',
    'session closed',
    'delete',
  ]);
});

it('restores playback and deletes the file when stopping fails', async () => {
  mocks.stop.mockRejectedValue(new Error('too short'));
  const recorder = createMobileAnswerRecorder(vi.fn());
  await recorder.start();
  await expect(recorder.stop()).rejects.toThrow('too short');
  expect(mocks.log).toEqual([
    'session open',
    'record',
    'release',
    'session closed',
    'delete',
  ]);
});

it('waits for a stop in progress when cancelled', async () => {
  let stopped: () => void = () => undefined;
  mocks.stop.mockReturnValue(
    new Promise<void>((resolve) => {
      stopped = resolve;
    }),
  );
  const recorder = createMobileAnswerRecorder(vi.fn());
  await recorder.start();
  const stopping = recorder.stop();
  const cancelled = vi.fn();
  void recorder.cancel().then(cancelled);
  await settle();
  expect(cancelled).not.toHaveBeenCalled();

  stopped();
  await stopping;
  await settle();
  expect(cancelled).toHaveBeenCalled();
  expect(mocks.log.filter((entry) => entry === 'release')).toHaveLength(1);
  expect(mocks.log.filter((entry) => entry === 'delete')).toHaveLength(1);
});

it('lets a cancelled recorder close the session before the next opens it', async () => {
  let prepared: () => void = () => undefined;
  mocks.prepare.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      prepared = resolve;
    }),
  );
  const first = createMobileAnswerRecorder(vi.fn());
  const starting = first.start();
  await settle();
  first.cancel();
  const second = createMobileAnswerRecorder(vi.fn()).start();
  await settle();
  prepared();
  await Promise.all([starting, second]);
  expect(mocks.log).toEqual([
    'session open',
    'release',
    'session closed',
    'delete',
    'session open',
    'record',
  ]);
});
