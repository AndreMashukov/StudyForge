/** @vitest-environment jsdom */
import { act, createRef } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { DocumentVoiceStudy } from './DocumentVoiceStudy';

const mocks = vi.hoisted(() => ({
  start: vi.fn(),
  reconnect: vi.fn(),
  stop: vi.fn(),
  reset: vi.fn(),
  send: vi.fn(),
  listeners: new Map<string, (message?: unknown) => void>(),
}));

vi.mock('../../../../store/api/DocumentVoice/DocumentVoiceApi', () => ({
  useStartDocumentVoiceMutation: () => [mocks.start],
}));

vi.mock('@vapi-ai/web', () => ({
  default: class {
    on(name: string, listener: (message?: unknown) => void) {
      mocks.listeners.set(name, listener);
      return this;
    }
    reconnect = mocks.reconnect;
    stop = mocks.stop;
    send = mocks.send;
  },
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const findButton = (label: string) =>
  Array.from(document.querySelectorAll('button')).find(
    (button) => button.textContent?.trim() === label,
  );

it('starts Talk for the open document and releases its microphone when the viewer changes', async () => {
  const microphone = { stop: vi.fn() };
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const session = {
    success: true,
    callId: 'study-call',
    joinUrl: 'https://vapi-test.daily.co/study-room',
    partialDocument: false,
  };
  const getUserMedia = vi.fn().mockResolvedValue({
    getAudioTracks: () => [microphone],
  });
  vi.stubGlobal(
    'navigator',
    Object.assign(Object.create(navigator), {
      mediaDevices: { getUserMedia },
    }),
  );
  mocks.start.mockReturnValue({
    unwrap: async () => session,
    reset: mocks.reset,
  });
  mocks.reconnect.mockResolvedValue(undefined);
  mocks.stop.mockResolvedValue(undefined);

  try {
    await act(async () => {
      root.render(
        <DocumentVoiceStudy
          key="biology"
          documentId="biology"
          title="Biology"
        />,
      );
    });
    const noticeId = findButton('Talk')?.getAttribute('aria-describedby');
    expect(document.getElementById(noticeId ?? '')?.textContent).toContain('saved to Notes');
    await act(async () => {
      findButton('Talk')?.click();
    });
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
    expect(mocks.start).toHaveBeenCalledWith({ documentId: 'biology' });
    expect(mocks.reconnect).toHaveBeenCalledWith(
      { id: session.callId, webCallUrl: session.joinUrl },
      { clientSideNoiseCancellationEnabled: false },
    );
    expect(document.querySelector('[role="status"]')?.textContent).toBe(
      'Listening',
    );

    await act(async () => {
      root.render(
        <DocumentVoiceStudy
          key="physics"
          documentId="physics"
          title="Physics"
        />,
      );
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(microphone.stop).toHaveBeenCalledOnce();
    expect(mocks.stop).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});

it('shows the setup error when reconnect emits an error and rejects', async () => {
  const microphone = { stop: vi.fn() };
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  vi.clearAllMocks();
  vi.stubGlobal(
    'navigator',
    Object.assign(Object.create(navigator), {
      mediaDevices: {
        getUserMedia: async () => ({ getAudioTracks: () => [microphone] }),
      },
    }),
  );
  mocks.start.mockReturnValue({
    unwrap: async () => ({
      callId: 'study-call',
      joinUrl: 'https://vapi-test.daily.co/study-room',
    }),
    reset: mocks.reset,
  });
  mocks.stop.mockResolvedValue(undefined);
  mocks.reconnect.mockImplementation(async () => {
    const error = new DOMException(
      'Microphone track ended',
      'NotReadableError',
    );
    mocks.listeners.get('error')?.({ type: 'reconnect-error', error });
    mocks.listeners.get('call-end')?.();
    mocks.listeners.get('message')?.({
      type: 'status-update',
      status: 'ended',
      endedReason: 'customer-ended-call',
    });
    throw error;
  });

  try {
    await act(async () => {
      root.render(<DocumentVoiceStudy documentId="biology" title="Biology" />);
    });
    await act(async () => findButton('Talk')?.click());
    expect(document.querySelector('[role="alert"]')?.textContent).toMatch(
      /microphone is unavailable/,
    );
    expect(microphone.stop).toHaveBeenCalledOnce();
    expect(findButton('Try again')).toBeDefined();
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});

it.each([
  {
    name: 'time limit',
    reason: 'exceeded-max-duration',
    role: 'status',
    text: /time limit/i,
  },
  {
    name: 'silence timeout',
    reason: 'silence-timed-out',
    role: 'status',
    text: /silence/i,
  },
  {
    name: 'room closure without a status update',
    role: 'status',
    text: /conversation ended/i,
  },
  {
    name: 'missing microphone audio',
    reason: 'call.in-progress.error-assistant-did-not-receive-customer-audio',
    role: 'alert',
    text: /didn’t receive microphone audio/i,
  },
])(
  'reports $name when Vapi closes the room',
  async ({ reason, role, text }) => {
    const microphone = { stop: vi.fn() };
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    vi.clearAllMocks();
    vi.stubGlobal(
      'navigator',
      Object.assign(Object.create(navigator), {
        mediaDevices: {
          getUserMedia: async () => ({ getAudioTracks: () => [microphone] }),
        },
      }),
    );
    mocks.start.mockReturnValue({
      unwrap: async () => ({
        callId: 'study-call',
        joinUrl: 'https://vapi-test.daily.co/study-room',
      }),
      reset: mocks.reset,
    });
    mocks.reconnect.mockResolvedValue(undefined);
    mocks.stop.mockResolvedValue(undefined);

    try {
      await act(async () => {
        root.render(
          <DocumentVoiceStudy documentId="biology" title="Biology" />,
        );
      });
      await act(async () => findButton('Talk')?.click());
      expect(document.body.textContent).toContain('up to 5 minutes');
      await act(async () => {
        if (reason) {
          mocks.listeners.get('message')?.({
            type: 'status-update',
            status: 'ended',
            endedReason: reason,
          });
        }
        mocks.listeners.get('error')?.({
          type: 'daily-error',
          error: { errorMsg: 'Meeting has ended', error: { type: 'ejected' } },
        });
        mocks.listeners.get('call-end')?.();
      });
      expect(document.querySelector(`[role="${role}"]`)?.textContent).toMatch(
        text,
      );
      expect(
        findButton(role === 'alert' ? 'Try again' : 'Start again'),
      ).toBeDefined();
      if (role === 'status')
        expect(document.querySelector('[role="alert"]')).toBeNull();
      expect(microphone.stop).toHaveBeenCalledOnce();
    } finally {
      await act(async () => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    }
  },
);

it.each(['individual', 'recap', 'offline', 'SDK error'])(
  'preserves the correct quiz recap when the call is %s',
  async (result) => {
    const microphone = { stop: vi.fn() };
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const contentRef = createRef<HTMLDivElement>();
    vi.clearAllMocks();
    vi.stubGlobal(
      'navigator',
      Object.assign(Object.create(navigator), {
        mediaDevices: {
          getUserMedia: async () => ({ getAudioTracks: () => [microphone] }),
        },
      }),
    );
    mocks.start.mockReturnValue({
      unwrap: async () => ({
        callId: 'study-call',
        joinUrl: 'https://vapi-test.daily.co/study-room',
        quizEnabled: true,
      }),
      reset: mocks.reset,
    });
    mocks.reconnect.mockImplementation(async () =>
      mocks.listeners.get('audio')?.(),
    );
    mocks.stop.mockResolvedValue(undefined);

    const sendProgress = (...questionNumbers: number[]) => {
      mocks.listeners.get('message')?.({
        type: 'tool-calls',
        toolCallList: [
          {
            function: {
              name: 'recordVoiceQuizProgress',
              arguments: JSON.stringify({
                answers: questionNumbers.map((questionNumber) => ({
                  questionNumber,
                  topic: `Topic ${questionNumber}`,
                  outcome: questionNumber === 1 ? 'understood' : 'review',
                  feedback: 'Document-grounded feedback.',
                  sectionHeading: [
                    'Cells',
                    'Different document',
                    'Unknown section',
                  ][questionNumber - 1],
                })),
              }),
            },
          },
        ],
      });
    };

    try {
      await act(async () => {
        root.render(
          <>
            <DocumentVoiceStudy
              documentId="biology"
              title="Biology"
              contentRef={contentRef}
            />
            <div ref={contentRef}>
              <h2>Cells</h2>
            </div>
            <h2>Different document</h2>
          </>,
        );
      });
      await act(async () => findButton('Talk')?.click());
      await act(async () => findButton('Quiz me')?.click());
      expect(mocks.send).toHaveBeenCalledWith({
        type: 'add-message',
        message: { role: 'user', content: 'Quiz me.' },
        triggerResponseEnabled: true,
      });

      await act(async () => {
        sendProgress(2, 2);
        sendProgress(1);
        sendProgress(1);
      });
      expect(document.body.textContent).toContain(
        '1 of 3 quiz questions complete',
      );

      const completed = result === 'individual' || result === 'recap';
      if (completed) {
        await act(async () => {
          if (result === 'individual') {
            sendProgress(3);
            sendProgress(2);
          } else {
            sendProgress(1, 2, 3);
            sendProgress(1, 2);
          }
        });
        expect(document.body.textContent).toContain('Quiz complete');
      } else {
        if (result === 'offline') {
          vi.useFakeTimers();
          await act(async () => {
            window.dispatchEvent(new Event('offline'));
            await vi.advanceTimersByTimeAsync(1000);
          });
          expect(microphone.stop).not.toHaveBeenCalled();
          await act(async () => {
            window.dispatchEvent(new Event('online'));
            await vi.advanceTimersByTimeAsync(5000);
          });
          expect(document.querySelector('[role="status"]')?.textContent).toBe(
            'Listening',
          );
        }
        await act(async () => {
          if (result === 'offline') {
            window.dispatchEvent(new Event('offline'));
            await vi.advanceTimersByTimeAsync(5000);
          } else {
            mocks.listeners.get('error')?.({ type: 'daily-error' });
          }
          sendProgress(1, 2);
        });
        expect(document.querySelector('[role="alert"]')?.textContent).toMatch(
          /interrupted/,
        );
        expect(findButton('Try again')).toBeDefined();
        expect(microphone.stop).toHaveBeenCalledOnce();
      }

      const recap = document.querySelector('[aria-label="Quiz recap"]');
      expect(recap?.querySelectorAll('li')).toHaveLength(completed ? 3 : 1);
      expect(recap?.textContent).toContain(
        'Understood. Document-grounded feedback.',
      );
      const review = recap?.querySelector('button');
      expect(review?.textContent).toBe(
        completed ? 'End call and review Cells' : 'Cells',
      );
      expect(recap?.querySelectorAll('button')).toHaveLength(1);
      if (result === 'individual') {
        const section = contentRef.current?.querySelector('h2');
        if (!section || !review) throw new Error('Missing review section');
        section.scrollIntoView = vi.fn();
        vi.useFakeTimers();
        await act(async () => review.click());
        await act(async () => vi.runOnlyPendingTimersAsync());
        expect(microphone.stop).toHaveBeenCalledOnce();
        expect(document.activeElement).toBe(section);
        expect(section.scrollIntoView).toHaveBeenCalledWith({
          block: 'center',
        });
      }
    } finally {
      await act(async () => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  },
);
