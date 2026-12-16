import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createVoiceStudyController,
  type VoiceEventListener,
} from './voiceStudyController';
import { findVoiceSection } from './voiceSectionMatching';
import { readVoiceTranscript } from './voiceTranscript';

function setup() {
  const prepare = vi.fn(async () => undefined);
  const join = vi.fn(async () => undefined);
  const close = vi.fn();
  const send = vi.fn();
  const setMuted = vi.fn();
  const events: VoiceEventListener[] = [];
  const startSession = vi.fn(async () => ({
    success: true as const,
    callId: 'call',
    joinUrl: 'https://vapi-test.daily.co/study-room',
    quizEnabled: true as const,
    partialDocument: true,
  }));
  const controller = createVoiceStudyController({
    createTransport: (listen) => {
      events.push(listen);
      return { prepare, join, close, send, setMuted };
    },
    startSession,
    describeSetupError: () => 'Could not set up microphone.',
  });
  return {
    controller,
    prepare,
    join,
    close,
    send,
    setMuted,
    events,
    startSession,
  };
}

afterEach(() => vi.useRealTimers());

describe('Voice Study controller', () => {
  it('does not create a call after microphone permission is denied', async () => {
    const { controller, prepare, startSession, close } = setup();
    prepare.mockRejectedValueOnce(new Error('permission denied'));
    await controller.start('doc');
    expect(startSession).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
    expect(controller.getState()).toMatchObject({
      status: 'ended',
      error: 'Could not set up microphone.',
    });
  });

  it('ignores late joins and messages after a session is closed', async () => {
    const { controller, events, join, close } = setup();
    let finishJoin: (() => void) | undefined;
    join.mockImplementationOnce(
      () =>
        new Promise<undefined>((resolve) => {
          finishJoin = () => resolve(undefined);
        }),
    );
    const old = controller.start('doc-one');
    await vi.waitFor(() => expect(join).toHaveBeenCalledOnce());
    controller.end();
    await controller.start('doc-two');
    finishJoin?.();
    await old;
    events[0]({ type: 'ended' });
    expect(controller.getState().status).toBe('connected');
    expect(close).toHaveBeenCalledOnce();
  });

  it('preserves setup errors after an SDK synthetic end event', async () => {
    const { controller, events, join } = setup();
    join.mockImplementationOnce(async () => {
      events[0]({ type: 'ended' });
      events[0]({
        type: 'message',
        message: {
          type: 'status-update',
          status: 'ended',
          endedReason: 'customer-ended-call',
        },
      });
      throw new Error('join failed');
    });
    await controller.start('doc');
    expect(controller.getState().error).toBe('Could not set up microphone.');
  });

  it('waits for assistant audio and keeps the first quiz result for each question', async () => {
    const { controller, events, send, setMuted } = setup();
    await controller.start('doc');
    const emit = events[0];
    controller.startQuiz();
    expect(send).not.toHaveBeenCalled();
    emit({ type: 'audio-ready' });
    controller.startQuiz();
    controller.startQuiz();
    expect(send).toHaveBeenCalledExactlyOnceWith({
      type: 'add-message',
      message: { role: 'user', content: 'Quiz me.' },
      triggerResponseEnabled: true,
    });
    controller.toggleMute();
    expect(setMuted).toHaveBeenCalledWith(true);
    emit({
      type: 'message',
      message: {
        type: 'transcript',
        transcriptType: 'final',
        role: 'assistant',
        transcript: 'Answer aloud.',
      },
    });
    const answer = {
      questionNumber: 2,
      topic: 'Topic',
      outcome: 'review',
      feedback: 'Try again.',
    };
    const progress = (args: unknown) =>
      emit({
        type: 'message',
        message: {
          type: 'tool-calls',
          toolCallList: [
            { function: { name: 'recordVoiceQuizProgress', arguments: args } },
          ],
        },
      });
    progress(JSON.stringify({ answers: [answer] }));
    progress({
      answers: [
        { ...answer, outcome: 'understood' },
        { ...answer, questionNumber: 1 },
      ],
    });
    emit({
      type: 'message',
      message: {
        type: 'status-update',
        status: 'ended',
        endedReason: 'exceeded-max-duration',
      },
    });
    expect(controller.getState()).toMatchObject({
      status: 'ended',
      muted: false,
      partialDocument: true,
      caption: { role: 'assistant', transcript: 'Answer aloud.' },
      quizAnswers: [{ ...answer, questionNumber: 1 }, answer],
      error: null,
    });
    expect(controller.getState().endNotice).toContain('time limit');
  });

  it('allows connectivity to recover within five seconds and ends a sustained interruption', async () => {
    vi.useFakeTimers();
    const { controller, close } = setup();
    await controller.start('doc');
    controller.setOnline(false);
    vi.advanceTimersByTime(4000);
    controller.setOnline(true);
    vi.advanceTimersByTime(5000);
    expect(controller.getState().status).toBe('connected');
    controller.setOnline(false);
    vi.advanceTimersByTime(5000);
    expect(controller.getState()).toMatchObject({
      status: 'ended',
      error: expect.stringContaining('interrupted'),
    });
    expect(close).toHaveBeenCalledOnce();
  });
});

it('offers a recap heading only when one visible section matches', () => {
  expect(
    findVoiceSection(['Core   concepts'], (text) => text, 'core concepts'),
  ).toBe('Core   concepts');
  expect(
    findVoiceSection(
      ['Core concepts', 'Core Concepts'],
      (text) => text,
      'core concepts',
    ),
  ).toBeUndefined();
});

it('parses stored transcript text and formatting without rendering HTML', () => {
  expect(
    readVoiceTranscript(
      '<p><strong>You</strong><br>&lt;user&gt; &amp; <script>bad()</script></p>',
    ),
  ).toEqual([
    [{ text: 'You', strong: true }, { text: '\n' }, { text: '<user> & ' }],
  ]);
});
