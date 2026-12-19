import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SPOKEN_ANSWER_MAX_SECONDS } from '@shared-types';
import {
  appendSpokenText,
  createSpokenAnswerController,
  formatSpokenAnswerTime,
  releaseSpokenAnswerMicrophone,
  type ISpokenAnswerClip,
  type SpokenAnswerController,
} from './spokenAnswerController';

const clip: ISpokenAnswerClip = {
  audioBase64: 'Vk9JQ0U=',
  mimeType: 'audio/webm',
};
const controllers: SpokenAnswerController[] = [];

function setup() {
  const recorder = {
    start: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    stop: vi
      .fn<() => Promise<ISpokenAnswerClip | null>>()
      .mockResolvedValue(clip),
    cancel: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
  };
  const transcribe = vi
    .fn<(sent: ISpokenAnswerClip) => Promise<string>>()
    .mockResolvedValue('Lipids.');
  const onText = vi.fn();
  const controller = createSpokenAnswerController({
    createRecorder: () => recorder,
    transcribe,
    onText,
    describeRecorderError: () => 'Allow the microphone.',
    describeTranscribeError: (error) => ({
      message: 'Couldn’t write it down.',
      canRetry: !(error instanceof RangeError),
    }),
  });
  controllers.push(controller);
  return { recorder, transcribe, onText, controller };
}

const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  for (const controller of controllers.splice(0)) controller.reset();
  vi.useRealTimers();
});

describe('spoken answer controller', () => {
  it('records, counts the seconds and hands over the words', async () => {
    const { controller, onText, transcribe } = setup();
    await controller.start();
    await vi.advanceTimersByTimeAsync(3000);
    expect(controller.getState()).toMatchObject({
      status: 'recording',
      seconds: 3,
    });

    controller.stop();
    expect(controller.getState().status).toBe('transcribing');
    await settle();
    expect(transcribe).toHaveBeenCalledWith(clip);
    expect(onText).toHaveBeenCalledExactlyOnceWith('Lipids.');
    expect(controller.getState()).toEqual({
      status: 'idle',
      seconds: 0,
      failure: null,
    });
  });

  it('stops by itself at the limit and keeps what was said', async () => {
    const { controller, recorder, onText } = setup();
    await controller.start();
    await vi.advanceTimersByTimeAsync(SPOKEN_ANSWER_MAX_SECONDS * 1000);
    expect(recorder.stop).toHaveBeenCalledTimes(1);
    expect(onText).toHaveBeenCalledWith('Lipids.');
  });

  it('discards a cancelled recording', async () => {
    const { controller, recorder, transcribe } = setup();
    await controller.start();
    controller.reset();
    await settle();
    expect(recorder.cancel).toHaveBeenCalledTimes(1);
    expect(transcribe).not.toHaveBeenCalled();
    expect(controller.getState().status).toBe('idle');
  });

  it('does not record when cancelled while asking for the microphone', async () => {
    const { controller, recorder } = setup();
    let allow: () => void = () => undefined;
    recorder.start.mockReturnValue(
      new Promise((resolve) => {
        allow = resolve;
      }),
    );
    const starting = controller.start();
    await settle();
    controller.reset();
    allow();
    await starting;
    expect(recorder.cancel).toHaveBeenCalled();
    expect(controller.getState().status).toBe('idle');
  });

  it('drops words that arrive after the question changed', async () => {
    const { controller, transcribe, onText } = setup();
    let answer: (text: string) => void = () => undefined;
    transcribe.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    await controller.start();
    controller.stop();
    await settle();
    controller.reset();
    answer('Late words');
    await settle();
    expect(onText).not.toHaveBeenCalled();
  });

  it('sends the same recording again after a failure', async () => {
    const { controller, recorder, transcribe, onText } = setup();
    transcribe.mockRejectedValueOnce(new Error('offline'));
    await controller.start();
    controller.stop();
    await settle();
    expect(controller.getState().failure).toEqual({
      message: 'Couldn’t write it down.',
      canRetry: true,
    });

    controller.retry();
    await settle();
    expect(recorder.start).toHaveBeenCalledTimes(1);
    expect(transcribe).toHaveBeenLastCalledWith(clip);
    expect(onText).toHaveBeenCalledWith('Lipids.');
  });

  it('forgets the recording when sending it again cannot help', async () => {
    const { controller, transcribe } = setup();
    transcribe.mockRejectedValueOnce(new RangeError('question changed'));
    await controller.start();
    controller.stop();
    await settle();
    controller.retry();
    await settle();
    expect(transcribe).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['silence', '  ', clip],
    ['an empty recording', 'unused', null],
  ])('says so after %s', async (_name, text, recorded) => {
    const { controller, recorder, transcribe, onText } = setup();
    recorder.stop.mockResolvedValue(recorded);
    transcribe.mockResolvedValue(text);
    await controller.start();
    controller.stop();
    await settle();
    expect(controller.getState().failure?.message).toMatch(/didn’t catch/);
    expect(onText).not.toHaveBeenCalled();
  });

  it('explains a refused microphone and can start again', async () => {
    const { controller, recorder } = setup();
    recorder.start.mockRejectedValueOnce(new Error('denied'));
    await controller.start();
    expect(controller.getState().failure).toEqual({
      message: 'Allow the microphone.',
      canRetry: false,
    });
    await controller.start();
    expect(controller.getState().status).toBe('recording');
  });

  it('hands over the microphone only after a cancelled recorder let go', async () => {
    const first = setup();
    const second = setup();
    let free: () => void = () => undefined;
    first.recorder.cancel.mockReturnValue(
      new Promise((resolve) => {
        free = resolve;
      }),
    );
    first.recorder.start.mockReturnValue(new Promise(() => undefined));
    void first.controller.start();
    await settle();

    // Another feature takes over while the microphone is still starting.
    const released = vi.fn();
    void releaseSpokenAnswerMicrophone().then(released);
    void second.controller.start();
    await settle();
    expect(first.recorder.cancel).toHaveBeenCalled();
    expect(released).not.toHaveBeenCalled();
    expect(second.recorder.start).not.toHaveBeenCalled();

    free();
    await settle();
    expect(released).toHaveBeenCalled();
    expect(second.recorder.start).toHaveBeenCalled();
  });

  it('lets one pad record at a time without losing what was said', async () => {
    const first = setup();
    const second = setup();
    await first.controller.start();
    await second.controller.start();
    await settle();
    expect(first.recorder.stop.mock.invocationCallOrder[0]).toBeLessThan(
      second.recorder.start.mock.invocationCallOrder[0],
    );
    expect(first.onText).toHaveBeenCalledWith('Lipids.');
    expect(second.controller.getState().status).toBe('recording');
  });
});

it('adds spoken words after existing text', () => {
  expect(appendSpokenText('', 'Lipids.')).toBe('Lipids.');
  expect(appendSpokenText('  ', 'Lipids.')).toBe('Lipids.');
  expect(appendSpokenText('It uses', 'lipids.')).toBe('It uses lipids.');
  expect(appendSpokenText('First.\n', 'Second.')).toBe('First.\nSecond.');
});

it('formats the elapsed time', () => {
  expect(formatSpokenAnswerTime(7)).toBe('0:07');
  expect(formatSpokenAnswerTime(120)).toBe('2:00');
});
