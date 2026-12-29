import { ServerResponse, IncomingMessage } from 'node:http';
import { Socket } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { waitForExternalDiagramQuiz } from './external-diagram-quiz-status';

const { onSnapshot, unsubscribe } = vi.hoisted(() => ({
  onSnapshot: vi.fn(),
  unsubscribe: vi.fn(),
}));
vi.mock('@study-forge/backend-core/lib/firestore-paths', () => ({
  FirestorePaths: { generationJob: () => ({ onSnapshot }) },
}));

function watch() {
  const response = new ServerResponse(new IncomingMessage(new Socket()));
  onSnapshot.mockReturnValue(unsubscribe);
  const result = waitForExternalDiagramQuiz('user', 'job', Date.now(), response);
  const [onUpdate] = onSnapshot.mock.lastCall ?? [];
  return {
    result,
    response,
    update: (fields: Record<string, string>) => onUpdate({ get: (key: string) => fields[key] }),
  };
}

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe('external diagram quiz job status', () => {
  it('waits past pending updates and unsubscribes on completion', async () => {
    const { result, update } = watch();
    update({ status: 'queued' });
    update({ status: 'processing' });
    expect(unsubscribe).not.toHaveBeenCalled();
    update({ status: 'completed' });
    await expect(result).resolves.toEqual({ status: 'completed' });
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it('returns the terminal error from the generation job', async () => {
    const { result, update } = watch();
    const error = 'The generated diagram quiz could not be verified against the source. Please try again.';
    update({ status: 'failed', error });
    await expect(result).resolves.toEqual({ status: 'failed', error });
  });

  it('stops waiting when the request deadline approaches', async () => {
    vi.useFakeTimers();
    const { result } = watch();
    await vi.advanceTimersByTimeAsync(240_000);
    await expect(result).resolves.toEqual({ status: 'pending' });
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it('removes the listener when the client disconnects', async () => {
    const { result, response } = watch();
    response.emit('close');
    await expect(result).resolves.toEqual({ status: 'pending' });
    expect(unsubscribe).toHaveBeenCalledOnce();
  });
});
