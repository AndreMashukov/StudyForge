import { beforeEach, expect, it, vi } from 'vitest';
import { createMobileVoiceTransport } from './mobileVoiceTransport';

const mocks = vi.hoisted(() => {
  const listeners = new Map<string, (value?: unknown) => void>();
  const call = {
    on: vi.fn((name: string, listener: (value?: unknown) => void) =>
      listeners.set(name, listener),
    ),
    join: vi.fn(async () => undefined),
    destroy: vi.fn(async () => undefined),
    setNativeInCallAudioMode: vi.fn(),
    setLocalAudio: vi.fn(),
    sendAppMessage: vi.fn(),
  };
  return {
    listeners,
    call,
    permission: vi.fn(),
    getPermission: vi.fn(),
    appState: { currentState: 'active', addEventListener: vi.fn() },
    createCallObject: vi.fn(() => call),
  };
});

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  AppState: mocks.appState,
}));
vi.mock('expo-audio', () => ({
  getRecordingPermissionsAsync: mocks.getPermission,
  requestRecordingPermissionsAsync: mocks.permission,
}));
vi.mock('@daily-co/react-native-daily-js', () => ({
  default: { createCallObject: mocks.createCallObject },
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listeners.clear();
  mocks.appState.currentState = 'active';
  mocks.getPermission.mockResolvedValue({ granted: false, canAskAgain: true });
});

it('joins a server-created room and sends the audio handshake and quiz command', async () => {
  mocks.permission.mockResolvedValue({ granted: true });
  const emit = vi.fn();
  const transport = createMobileVoiceTransport(emit);
  await transport.prepare();
  await transport.join({
    success: true,
    callId: 'call',
    joinUrl: 'https://vapi-test.daily.co/room',
    meetingToken: 'token',
    partialDocument: false,
  });
  expect(mocks.createCallObject).toHaveBeenCalledWith({
    videoSource: false,
    reactNativeConfig: {
      androidInCallNotification: { disableForCustomOverride: true },
    },
  });
  expect(mocks.call.setNativeInCallAudioMode).toHaveBeenCalledWith('video');
  expect(mocks.call.join).toHaveBeenCalledWith({
    url: 'https://vapi-test.daily.co/room',
    token: 'token',
    startVideoOff: true,
    startAudioOff: false,
  });

  const audio = {
    track: { kind: 'audio' },
    participant: { local: false, user_name: 'Vapi Speaker' },
  };
  mocks.listeners.get('track-started')?.(audio);
  mocks.listeners.get('track-started')?.(audio);
  expect(mocks.call.sendAppMessage).toHaveBeenCalledExactlyOnceWith('playable');
  expect(emit).toHaveBeenCalledWith({ type: 'audio-ready' });
  mocks.listeners.get('app-message')?.({ data: 'listening' });
  mocks.listeners.get('app-message')?.({
    data: JSON.stringify({
      type: 'speech-update',
      role: 'assistant',
      status: 'started',
    }),
  });
  expect(emit).toHaveBeenLastCalledWith({ type: 'speaking', speaking: true });
  const message = {
    type: 'add-message',
    message: { role: 'user', content: 'Quiz me.' },
    triggerResponseEnabled: true,
  } as const;
  transport.send(message);
  expect(mocks.call.sendAppMessage).toHaveBeenLastCalledWith(
    JSON.stringify(message),
  );
  transport.setMuted(true);
  expect(mocks.call.setLocalAudio).toHaveBeenCalledWith(false);
  transport.close();
  transport.close();
  await vi.waitFor(() => expect(mocks.call.destroy).toHaveBeenCalledOnce());
});

it('reports denied permissions before opening a native room', async () => {
  mocks.permission.mockResolvedValue({ granted: false });
  const transport = createMobileVoiceTransport(vi.fn());
  await expect(transport.prepare()).rejects.toThrow('Allow microphone access');
  expect(mocks.createCallObject).not.toHaveBeenCalled();
});

it('keeps the permission prompt active until Android restores the foreground', async () => {
  mocks.appState.currentState = 'background';
  mocks.permission.mockResolvedValue({ granted: true });
  let resume: ((next: string) => void) | undefined;
  const remove = vi.fn();
  mocks.appState.addEventListener.mockImplementation(
    (_event: string, listener: (next: string) => void) => {
      resume = listener;
      return { remove };
    },
  );
  const prompt = vi.fn();
  const preparation = createMobileVoiceTransport(vi.fn(), prompt).prepare();

  await vi.waitFor(() => expect(resume).toBeDefined());
  expect(prompt).toHaveBeenCalledExactlyOnceWith(true);
  resume?.('active');
  await preparation;
  expect(prompt).toHaveBeenLastCalledWith(false);
  expect(remove).toHaveBeenCalledOnce();
});
