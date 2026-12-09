import { describe, expect, it } from 'vitest';
import {
  createStudyClock,
  localDateKey,
  localDayEndMs,
  STUDY_SESSION_GAP_MS,
  type IStudyContext,
} from './studyClock';
import {
  compactIntervals,
  countSessions,
  flatToIntervals,
  intervalsToFlat,
  unionIntervals,
  unionSeconds,
} from './studyIntervals';

const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 9, 12, 0, 0);
const quiz: IStudyContext = {
  surface: 'player',
  artifactId: 'q1',
  artifactType: 'quiz',
  directoryId: 'd1',
};
const cards: IStudyContext = {
  surface: 'player',
  artifactId: 'f1',
  artifactType: 'flashcardSet',
  directoryId: 'd1',
};

function clock(tz = 0) {
  return createStudyClock({
    instanceId: 'x',
    tzOffsetMinutes: () => tz,
  });
}

describe('study clock', () => {
  it('counts from the first to the last action, pauses included', () => {
    const c = clock();
    c.action(quiz, T0);
    c.action(quiz, T0 + 4 * MIN);
    c.action(quiz, T0 + 12 * MIN);
    const pieces = c.drain(T0 + 12 * MIN);
    expect(pieces).toHaveLength(1);
    expect(pieces[0]).toMatchObject({
      startMs: T0,
      endMs: T0 + 12 * MIN,
      artifactId: 'q1',
      localDate: '2026-12-09',
    });
  });

  it('ends a session after a pause longer than the gap, at the last action', () => {
    const c = clock();
    const resumed = T0 + 3 * MIN + STUDY_SESSION_GAP_MS + 1;
    c.action(quiz, T0);
    c.action(quiz, T0 + 3 * MIN);
    c.action(quiz, resumed);
    c.action(quiz, resumed + 5 * MIN);
    const pieces = c.drain(resumed + 5 * MIN);
    expect(pieces.map((p) => [p.startMs - T0, p.endMs - T0])).toEqual([
      [0, 3 * MIN],
      [resumed - T0, resumed - T0 + 5 * MIN],
    ]);
  });

  it('credits a short pause to the context that was on screen before it', () => {
    const c = clock();
    c.action(quiz, T0);
    c.action(cards, T0 + 8 * MIN); // 8 min with the quiz open, then flashcards
    c.action(cards, T0 + 10 * MIN);
    const pieces = c.drain(T0 + 10 * MIN);
    expect(pieces.map((p) => [p.artifactId, p.endMs - p.startMs])).toEqual([
      ['q1', 8 * MIN],
      ['f1', 2 * MIN],
    ]);
  });

  it('never returns the same time twice', () => {
    const c = clock();
    c.action(quiz, T0);
    c.action(quiz, T0 + 5 * MIN);
    const first = c.drain(T0 + 5 * MIN);
    expect(c.drain(T0 + 5 * MIN)).toEqual([]);
    c.action(quiz, T0 + 7 * MIN);
    const second = c.drain(T0 + 7 * MIN);
    expect(first[0].endMs).toBe(second[0].startMs);
    expect(second[0].endMs - second[0].startMs).toBe(2 * MIN);
    expect(new Set([...first, ...second].map((p) => p.id)).size).toBe(2);
  });

  it('keeps counting while held, and stops at release', () => {
    const c = clock();
    const narration: IStudyContext = {
      surface: 'narration',
      artifactId: 'doc1',
      artifactType: 'document',
      directoryId: 'd1',
    };
    c.hold(narration, { atMs: T0 });
    const during = c.drain(T0 + 30 * MIN);
    expect(during[0].endMs - during[0].startMs).toBe(30 * MIN);
    c.release(T0 + 45 * MIN);
    const after = c.drain(T0 + 90 * MIN);
    expect(after[0].endMs - after[0].startMs).toBe(15 * MIN);
    expect(c.drain(T0 + 200 * MIN)).toEqual([]);
  });

  it('stops a hold that has a safety limit and was never released', () => {
    const c = clock();
    const chat: IStudyContext = { surface: 'chat', directoryId: 'd1' };
    c.hold(chat, { atMs: T0, maxMs: 10 * MIN });
    const pieces = c.drain(T0 + 3 * 60 * MIN);
    expect(pieces).toHaveLength(1);
    expect(pieces[0].endMs - pieces[0].startMs).toBe(10 * MIN);
  });

  it('re-arms the limit when the same hold is renewed', () => {
    const c = clock();
    const chat: IStudyContext = { surface: 'chat', directoryId: 'd1' };
    c.hold(chat, { atMs: T0, maxMs: 10 * MIN });
    c.hold(chat, { atMs: T0 + 8 * MIN, maxMs: 10 * MIN });
    const pieces = c.drain(T0 + 30 * MIN);
    expect(pieces[0].endMs - pieces[0].startMs).toBe(18 * MIN);
  });

  it('ends the stretch when paused, so coming back does not credit the pause', () => {
    const c = clock();
    c.action(quiz, T0);
    c.action(quiz, T0 + 4 * MIN);
    c.pause(T0 + 6 * MIN); // left the app two minutes after the last action
    c.action(quiz, T0 + 12 * MIN); // back within the gap
    c.action(quiz, T0 + 15 * MIN);
    const pieces = c.drain(T0 + 15 * MIN);
    expect(pieces.map((p) => [p.startMs - T0, p.endMs - T0])).toEqual([
      [0, 6 * MIN],
      [12 * MIN, 15 * MIN],
    ]);
  });

  it('caps passive reading at one gap and ignores background pauses during narration', () => {
    const c = clock();
    c.action({ surface: 'reader' }, T0);
    c.pause(T0 + 3 * 60 * MIN);
    expect(c.drain(T0 + 3 * 60 * MIN)[0].endMs - T0).toBe(STUDY_SESSION_GAP_MS);

    const held = clock();
    held.hold({ surface: 'narration', directoryId: 'd1' }, { atMs: T0 });
    held.pause(T0 + 5 * MIN);
    held.release(T0 + 20 * MIN);
    expect(held.drain(T0 + 20 * MIN)[0].endMs - T0).toBe(20 * MIN);
  });

  it('resumes passive reading on input after the idle cap', () => {
    const c = clock();
    const reader: IStudyContext = { surface: 'reader' };
    c.action(reader, T0);
    c.action(reader, T0 + 12 * MIN);
    const pieces = c.drain(T0 + 14 * MIN);
    expect(
      pieces.map(({ startMs, endMs }) => [startMs - T0, endMs - T0]),
    ).toEqual([
      [0, 10 * MIN],
      [12 * MIN, 14 * MIN],
    ]);
  });

  it('splits at local midnight', () => {
    // UTC+8: 2026-12-09 15:30 UTC is 23:30 local on the 9th.
    const start = Date.UTC(2026, 11, 9, 15, 30, 0);
    const c = clock(8 * 60);
    for (let minute = 0; minute <= 50; minute += 5)
      c.action(quiz, start + minute * MIN);
    const pieces = c.drain(start + 50 * MIN);
    expect(pieces.map((p) => [p.localDate, p.endMs - p.startMs])).toEqual([
      ['2026-12-09', 30 * MIN],
      ['2026-12-10', 20 * MIN],
    ]);
    expect(pieces[0].tzOffsetMin).toBe(480);
  });

  it('drops slivers and caps one piece at four hours', () => {
    const c = clock();
    c.action(quiz, T0);
    c.action(quiz, T0 + 500);
    expect(c.drain(T0 + 500)).toEqual([]);
    const long = clock();
    long.hold({ surface: 'narration', directoryId: 'd1' }, { atMs: T0 });
    const pieces = long.drain(T0 + 9 * 60 * MIN);
    expect(pieces).toHaveLength(1);
    expect(pieces[0].endMs - pieces[0].startMs).toBe(4 * 60 * MIN);
  });

  it('ignores an action dated before the last one', () => {
    const c = clock();
    c.action(quiz, T0 + 5 * MIN);
    c.action(quiz, T0);
    const pieces = c.drain(T0 + 5 * MIN);
    expect(pieces).toEqual([]);
  });
});

describe('local day helpers', () => {
  it('names the local day and finds the next midnight', () => {
    const ms = Date.UTC(2026, 11, 9, 16, 30, 0);
    expect(localDateKey(ms, 480)).toBe('2026-12-10');
    expect(localDateKey(ms, -300)).toBe('2026-12-09');
    expect(localDayEndMs(ms, 480)).toBe(Date.UTC(2026, 11, 10, 16, 0, 0));
  });
});

describe('study intervals', () => {
  it('joins overlapping and touching intervals once', () => {
    expect(
      unionIntervals([
        [10, 20],
        [0, 5],
        [5, 8],
        [15, 30],
      ]),
    ).toEqual([
      [0, 8],
      [10, 30],
    ]);
  });

  it('counts overlapping time on two devices once', () => {
    expect(
      unionSeconds([
        [0, 40 * MIN],
        [20 * MIN, 60 * MIN],
      ]),
    ).toBe(60 * 60);
  });

  it('counts sessions by the 10-minute gap', () => {
    expect(
      countSessions([
        [0, 5 * MIN],
        [12 * MIN, 20 * MIN], // 7 min after the first: same session
        [40 * MIN, 45 * MIN], // 20 min later: a second session
      ]),
    ).toBe(2);
    expect(countSessions([])).toBe(0);
  });

  it('round-trips the flat storage form and skips bad values', () => {
    const intervals: [number, number][] = [
      [1, 2],
      [5, 9],
    ];
    expect(flatToIntervals(intervalsToFlat(intervals))).toEqual(intervals);
    expect(flatToIntervals([1, 2, 'x', 4, 9])).toEqual([[1, 2]]);
    expect(flatToIntervals(undefined)).toEqual([]);
  });

  it('joins the closest stretches when a day gets too long', () => {
    const many: [number, number][] = [
      [0, 10],
      [20, 30],
      [31, 40],
      [100, 110],
    ];
    expect(compactIntervals(many, 3)).toEqual([
      [0, 10],
      [20, 40],
      [100, 110],
    ]);
  });
});
