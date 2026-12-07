import { STUDY_SESSION_GAP_MS } from './studyClock';

/** `[startMs, endMs]`. Stored flat in Firestore (`[s0, e0, s1, e1, …]`) because it has no nested arrays. */
export type StudyInterval = [number, number];

/** A day never holds more separate stretches than this; closest ones are joined beyond it. */
export const MAX_STUDY_INTERVALS = 250;

export function flatToIntervals(flat: unknown): StudyInterval[] {
  if (!Array.isArray(flat)) return [];
  const intervals: StudyInterval[] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) {
    const start: unknown = flat[i];
    const end: unknown = flat[i + 1];
    if (
      typeof start === 'number' &&
      typeof end === 'number' &&
      Number.isFinite(start) &&
      Number.isFinite(end) &&
      end > start
    )
      intervals.push([start, end]);
  }
  return intervals;
}

export function intervalsToFlat(intervals: StudyInterval[]): number[] {
  return intervals.flatMap(([start, end]) => [start, end]);
}

/** Sorted, with overlapping and touching intervals joined. The same time recorded twice counts once. */
export function unionIntervals(intervals: StudyInterval[]): StudyInterval[] {
  const sorted = [...intervals]
    .filter(([start, end]) => end > start)
    .sort((a, b) => a[0] - b[0]);
  const merged: StudyInterval[] = [];
  for (const [start, end] of sorted) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

/** Whole seconds covered by the union of the intervals. */
export function unionSeconds(intervals: StudyInterval[]): number {
  return Math.round(
    unionIntervals(intervals).reduce((sum, [s, e]) => sum + (e - s), 0) / 1000,
  );
}

/** Study sessions: stretches separated by more than `gapMs` are different sessions. */
export function countSessions(
  intervals: StudyInterval[],
  gapMs: number = STUDY_SESSION_GAP_MS,
): number {
  let sessions = 0;
  let sessionEnd = -Infinity;
  for (const [start, end] of unionIntervals(intervals)) {
    if (start - sessionEnd > gapMs) sessions += 1;
    sessionEnd = Math.max(sessionEnd, end);
  }
  return sessions;
}

/**
 * Keeps a day's record small by joining the two closest stretches until at most
 * `max` remain. This only adds time that lies between two nearby stretches.
 */
export function compactIntervals(
  intervals: StudyInterval[],
  max: number = MAX_STUDY_INTERVALS,
): StudyInterval[] {
  const result = unionIntervals(intervals);
  while (result.length > max) {
    let closest = 0;
    let smallestGap = Infinity;
    for (let i = 0; i + 1 < result.length; i += 1) {
      const gap = result[i + 1][0] - result[i][1];
      if (gap < smallestGap) {
        smallestGap = gap;
        closest = i;
      }
    }
    result.splice(closest, 2, [result[closest][0], result[closest + 1][1]]);
  }
  return result;
}
