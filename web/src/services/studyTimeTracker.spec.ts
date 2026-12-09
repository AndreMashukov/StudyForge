import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  countSessions,
  createStudyClock,
  unionSeconds,
  type IStudyPiece,
} from '@studyforge/client-data';
import { createStudyTimeTracker } from './studyTimeTracker';

vi.mock('../config/firebase', () => ({ auth: { currentUser: null } }));
vi.mock('@studyforge/client-data', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@studyforge/client-data')>();
  return { ...actual, recordStudyPiecesInFirestore: vi.fn() };
});

const MIN = 60_000;
const T0 = Date.UTC(2026, 12 - 1, 9, 12, 0, 0);
const quiz = {
  surface: 'player' as const,
  artifactId: 'q1',
  artifactType: 'quiz' as const,
  directoryId: 'd1',
};

function setup(userId: string | null = 'u1') {
  let clockNow = T0;
  let stored: string | null = null;
  const sent: { userId: string; pieces: IStudyPiece[] }[] = [];
  const send = vi.fn(async (uid: string, pieces: IStudyPiece[]) => {
    sent.push({ userId: uid, pieces });
  });
  const onSaved = vi.fn();
  const tracker = createStudyTimeTracker({
    clock: createStudyClock({
      now: () => clockNow,
      instanceId: 'w',
      tzOffsetMinutes: () => 0,
    }),
    readOutbox: () => stored,
    writeOutbox: (value) => {
      stored = value;
    },
    send,
    onSaved,
    getUserId: () => userId ?? undefined,
    now: () => clockNow,
  });
  return {
    tracker,
    send,
    onSaved,
    sent,
    advance: (ms: number) => {
      clockNow += ms;
    },
    stored: () => stored,
  };
}

describe('study time tracker', () => {
  beforeEach(() => vi.clearAllMocks());

  it('queues what it drains, sends it, and empties the queue', async () => {
    const t = setup();
    t.tracker.action(quiz);
    t.advance(4 * MIN);
    t.tracker.action(quiz);
    await t.tracker.flush();
    expect(t.sent).toHaveLength(1);
    expect(t.sent[0].pieces[0]).toMatchObject({ artifactId: 'q1' });
    expect(t.sent[0].pieces[0].endMs - t.sent[0].pieces[0].startMs).toBe(
      4 * MIN,
    );
    expect(t.tracker.queuedPieces()).toBe(0);
  });

  it('keeps time that could not be sent and sends it again later', async () => {
    const t = setup();
    t.send.mockRejectedValueOnce(new Error('offline'));
    t.tracker.action(quiz);
    t.advance(3 * MIN);
    t.tracker.action(quiz);
    await t.tracker.flush();
    expect(t.tracker.queuedPieces()).toBe(1);
    expect(t.tracker.hasPending()).toBe(true);
    expect(t.onSaved).not.toHaveBeenCalled();

    await t.tracker.flush();
    expect(t.send).toHaveBeenCalledTimes(2);
    expect(t.send.mock.calls[0][1][0].id).toBe(t.send.mock.calls[1][1][0].id);
    expect(t.tracker.queuedPieces()).toBe(0);
    expect(t.tracker.hasPending()).toBe(false);
    expect(t.onSaved).toHaveBeenCalledOnce();
  });

  it('survives a closed tab: the next load sends what was queued', async () => {
    const t = setup();
    t.send.mockRejectedValue(new Error('page is closing'));
    t.tracker.action(quiz);
    t.advance(2 * MIN);
    t.tracker.pause();
    await t.tracker.flush();
    const saved = t.stored();
    expect(saved).toContain('q1');

    const reloaded = setup();
    // same stored queue, new page
    const again = createStudyTimeTracker({
      readOutbox: () => saved,
      writeOutbox: () => undefined,
      send: reloaded.send,
      getUserId: () => 'u1',
    });
    await again.flush();
    expect(reloaded.send).toHaveBeenCalledTimes(1);
  });

  it("does not send another account's time", async () => {
    const t = setup('u1');
    t.tracker.action(quiz);
    t.advance(2 * MIN);
    t.tracker.action(quiz);
    await t.tracker.flush();
    const saved = t.stored();

    const other = setup('u2');
    const tracker = createStudyTimeTracker({
      readOutbox: () =>
        saved ?? (JSON.stringify({ v: 1, entries: [] }) as string),
      writeOutbox: () => undefined,
      send: other.send,
      getUserId: () => 'u2',
    });
    await tracker.flush();
    expect(other.send).not.toHaveBeenCalled();
  });

  it('drops time recorded while signed out', async () => {
    const t = setup(null);
    t.tracker.action(quiz);
    t.advance(2 * MIN);
    t.tracker.action(quiz);
    await t.tracker.flush();
    expect(t.send).not.toHaveBeenCalled();
    expect(t.tracker.queuedPieces()).toBe(0);
  });

  it('ignores a damaged queue', async () => {
    const tracker = createStudyTimeTracker({
      readOutbox: () => '{not json',
      writeOutbox: () => undefined,
      send: vi.fn(),
      getUserId: () => 'u1',
    });
    expect(tracker.queuedPieces()).toBe(0);
    await expect(tracker.flush()).resolves.toBeUndefined();
  });

  it.each([
    { gap: 9 * MIN + 51_000, sessions: 1 },
    { gap: 12 * MIN + 44_000, sessions: 2 },
  ])(
    'excludes a $gap ms Library visit and records $sessions study sessions',
    async ({ gap, sessions }) => {
      const t = setup();
      t.tracker.action(quiz);
      t.advance(2 * MIN);
      t.tracker.leave(quiz);
      t.advance(gap);
      t.tracker.action(quiz);
      t.advance(MIN);
      t.tracker.leave(quiz);
      await t.tracker.flush();
      const intervals = t.sent.flatMap(({ pieces }) =>
        pieces.map(({ startMs, endMs }): [number, number] => [
          startMs - T0,
          endMs - T0,
        ]),
      );
      expect(intervals).toEqual([
        [0, 2 * MIN],
        [2 * MIN + gap, 3 * MIN + gap],
      ]);
      expect(countSessions(intervals)).toBe(sessions);
    },
  );

  it('counts a short visible return after a long break and ignores a later hidden unmount', async () => {
    const t = setup();
    t.tracker.action(quiz);
    t.advance(2 * MIN);
    t.tracker.pause();
    t.advance(12 * MIN);
    t.tracker.action(quiz);
    t.advance(48_000);
    t.tracker.pause();
    t.advance(16 * MIN);
    t.tracker.leave(quiz);
    await t.tracker.flush();

    const intervals = t.sent.flatMap(({ pieces }) =>
      pieces.map(({ startMs, endMs }): [number, number] => [startMs, endMs]),
    );
    expect(unionSeconds(intervals)).toBe(168);
    expect(countSessions(intervals)).toBe(2);
  });

  it('keeps reading credit up to the idle limit across periodic saves', async () => {
    const t = setup();
    const reader = {
      ...quiz,
      surface: 'reader' as const,
      artifactType: 'document' as const,
    };
    t.tracker.action(reader);
    t.advance(6 * MIN);
    await t.tracker.flush();
    t.advance(6 * MIN);
    t.tracker.leave(reader);
    await t.tracker.flush();

    const pieces = t.sent.flatMap((entry) => entry.pieces);
    expect(
      pieces.map(({ startMs, endMs }) => [startMs - T0, endMs - T0]),
    ).toEqual([
      [0, 6 * MIN],
      [6 * MIN, 10 * MIN],
    ]);
  });

  it('sends pieces queued while the first write is in flight', async () => {
    const t = setup();
    let finishWrite: () => void = () => undefined;
    t.send.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishWrite = resolve;
        }),
    );
    t.tracker.action(quiz);
    t.advance(2 * MIN);
    t.tracker.leave(quiz);
    t.advance(5 * MIN);
    t.tracker.action(quiz);
    t.advance(MIN);
    t.tracker.leave(quiz);
    const saved = t.tracker.flush();
    expect(t.tracker.hasPending()).toBe(true);
    expect(t.send).toHaveBeenCalledOnce();

    finishWrite();
    await saved;
    expect(t.send).toHaveBeenCalledTimes(2);
    expect(t.tracker.hasPending()).toBe(false);
  });
});
