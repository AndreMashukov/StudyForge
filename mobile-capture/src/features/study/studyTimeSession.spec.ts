import { describe, expect, it, vi } from 'vitest';
import {
  createStudyClock,
  type IStudyPiece,
} from '@studyforge/client-data/studyClock';
import { createStudyTimeSession } from './studyTimeSession';

const quiz = {
  surface: 'player' as const,
  artifactType: 'quiz' as const,
  artifactId: 'quiz-1',
  directoryId: 'dir-1',
};

function setup(userId: string | null = 'user-1') {
  let nowMs = Date.UTC(2026, 10, 16, 10, 0, 0);
  const enqueue = vi
    .fn<(userId: string, pieces: IStudyPiece[]) => Promise<void>>()
    .mockResolvedValue(undefined);
  const session = createStudyTimeSession({
    clock: createStudyClock({
      now: () => nowMs,
      tzOffsetMinutes: () => 0,
      instanceId: 'test',
    }),
    enqueue,
    getUserId: () => userId ?? undefined,
  });
  return {
    session,
    enqueue,
    advance: (ms: number) => {
      nowMs += ms;
    },
  };
}

describe('mobile study time session', () => {
  it('hands the time so far to the outbox for the signed-in user', async () => {
    const { session, enqueue, advance } = setup();
    session.action(quiz);
    advance(120_000);
    session.touch();
    await session.save();

    expect(enqueue).toHaveBeenCalledTimes(1);
    const [userId, pieces] = enqueue.mock.calls[0] ?? [];
    expect(userId).toBe('user-1');
    expect(pieces?.[0]).toMatchObject({
      surface: 'player',
      artifactId: 'quiz-1',
      directoryId: 'dir-1',
    });
    expect((pieces?.[0]?.endMs ?? 0) - (pieces?.[0]?.startMs ?? 0)).toBe(
      120_000,
    );
  });

  it('drops time earned while signed out', async () => {
    const { session, enqueue, advance } = setup(null);
    session.action(quiz);
    advance(60_000);
    session.touch();
    await session.save();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('does not send the same time twice', async () => {
    const { session, enqueue, advance } = setup();
    session.action(quiz);
    advance(60_000);
    session.touch();
    await session.save();
    await session.save();
    expect(enqueue).toHaveBeenCalledTimes(1);
  });

  it('starts a new interval when the app returns to the foreground', async () => {
    const { session, enqueue, advance } = setup();
    session.action(quiz);
    advance(60_000);
    session.pause();
    advance(8 * 60_000); // phone in a pocket, still inside the 10 min gap
    session.touch();
    advance(30_000);
    session.leave(quiz);
    await session.save();

    const pieces = enqueue.mock.calls.flatMap(([, list]) => list);
    const total = pieces.reduce((sum, p) => sum + (p.endMs - p.startMs), 0);
    expect(total).toBe(90_000);
  });

  it('saves on leave and forgets the screen', async () => {
    const { session, enqueue, advance } = setup();
    session.action(quiz);
    advance(90_000);
    session.leave(quiz);
    await Promise.resolve();
    expect(enqueue).toHaveBeenCalledTimes(1);

    advance(60_000);
    session.touch(); // nothing on screen any more
    await session.save();
    expect(enqueue).toHaveBeenCalledTimes(1);
  });

  it('keeps counting narration while held and releases at the playback time', async () => {
    const { session, enqueue, advance } = setup();
    const narration = {
      surface: 'narration' as const,
      artifactType: 'document' as const,
      artifactId: 'doc-1',
      directoryId: 'dir-1',
    };
    session.hold(narration);
    advance(15 * 60_000);
    session.release();
    await session.save();

    const pieces = enqueue.mock.calls.flatMap(([, list]) => list);
    const total = pieces.reduce((sum, p) => sum + (p.endMs - p.startMs), 0);
    expect(total).toBe(15 * 60_000);
    expect(pieces.every((p) => p.surface === 'narration')).toBe(true);
  });
});
