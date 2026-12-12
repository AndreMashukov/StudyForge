/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { DocumentVoiceStudy } from './DocumentVoiceStudy';

const mocks = vi.hoisted(() => ({
  start: vi.fn(),
  reconnect: vi.fn(),
  stop: vi.fn(),
  reset: vi.fn(),
}));

vi.mock('../../../../store/api/DocumentVoice/DocumentVoiceApi', () => ({
  useStartDocumentVoiceMutation: () => [mocks.start],
}));

vi.mock('@vapi-ai/web', () => ({
  default: class {
    on() {
      return this;
    }
    reconnect = mocks.reconnect;
    stop = mocks.stop;
  },
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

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

  const findButton = (label: string) =>
    Array.from(document.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === label,
    );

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
