import type { ArtifactType } from '@shared-types';

/** A pause longer than this ends a study session (ADR 024). */
export const STUDY_SESSION_GAP_MS = 10 * 60_000;

/** One piece never covers more than this; guards against clock jumps and sleeping devices. */
const MAX_PIECE_MS = 4 * 60 * 60_000;
const MIN_PIECE_MS = 1000;
const DAY_MS = 24 * 60 * 60_000;

export type StudySurface =
  | 'player'
  | 'reader'
  | 'review'
  | 'chat'
  | 'narration';

/** What the learner was doing. Time is credited to the context that was on screen. */
export interface IStudyContext {
  surface: StudySurface;
  artifactId?: string;
  artifactType?: ArtifactType;
  directoryId?: string;
}

/** A stretch of study time in one context, inside one local day. */
export interface IStudyPiece extends IStudyContext {
  /** Unique per clock instance and start time, so retries can be recognised. */
  id: string;
  startMs: number;
  endMs: number;
  /** Local calendar day of `startMs`, `YYYY-MM-DD`. */
  localDate: string;
  /** Minutes east of UTC when the piece was recorded. */
  tzOffsetMin: number;
}

export interface IStudyClockOptions {
  gapMs?: number;
  now?: () => number;
  /** Minutes east of UTC at the given instant. Defaults to the device zone. */
  tzOffsetMinutes?: (atMs: number) => number;
  /** Distinguishes pieces from different tabs, devices and app launches. */
  instanceId?: string;
}

export interface IStudyHoldOptions {
  atMs?: number;
  /** Safety release: stop crediting time this long after the hold started. */
  maxMs?: number;
}

export interface IStudyClock {
  /** The learner did something. */
  action(ctx: IStudyContext, atMs?: number): void;
  /** Time counts without further actions (narration playing, a chat reply streaming). */
  hold(ctx: IStudyContext, options?: IStudyHoldOptions): void;
  /** Stop a hold. Time counted until `atMs`. */
  release(atMs?: number): void;
  /**
   * The learner left or the app went to the background. Close the open stretch
   * using the same idle limits as normal study. Has no effect while held.
   */
  pause(atMs?: number): void;
  /** Take the time recorded so far. Never returns the same time twice. */
  drain(atMs?: number): IStudyPiece[];
  /** True while something is waiting to be drained or a stretch is still open. */
  isOpen(): boolean;
}

interface IRawPiece {
  ctx: IStudyContext;
  startMs: number;
  endMs: number;
}

interface IOpenPiece {
  ctx: IStudyContext;
  key: string;
  startMs: number;
}

export function studyContextKey(ctx: IStudyContext): string {
  return [
    ctx.surface,
    ctx.artifactType ?? '',
    ctx.artifactId ?? '',
    ctx.directoryId ?? '',
  ].join('|');
}

/** Local calendar day (`YYYY-MM-DD`) of an instant, for a zone `offsetMin` minutes east of UTC. */
export function localDateKey(ms: number, offsetMin: number): string {
  return new Date(ms + offsetMin * 60_000).toISOString().slice(0, 10);
}

/** The first instant of the next local day. */
export function localDayEndMs(ms: number, offsetMin: number): number {
  const local = ms + offsetMin * 60_000;
  return (Math.floor(local / DAY_MS) + 1) * DAY_MS - offsetMin * 60_000;
}

export function deviceTzOffsetMinutes(atMs: number): number {
  // getTimezoneOffset is minutes WEST of UTC, so flip the sign.
  return -new Date(atMs).getTimezoneOffset();
}

function randomInstanceId(): string {
  return Math.random().toString(36).slice(2, 10);
}

function toPieces(
  raw: IRawPiece[],
  instanceId: string,
  tzOffsetMinutes: (atMs: number) => number,
): IStudyPiece[] {
  const pieces: IStudyPiece[] = [];
  for (const piece of raw) {
    const end = Math.min(piece.endMs, piece.startMs + MAX_PIECE_MS);
    let start = piece.startMs;
    while (start < end) {
      const offset = tzOffsetMinutes(start);
      const segmentEnd = Math.min(end, localDayEndMs(start, offset));
      if (segmentEnd - start >= MIN_PIECE_MS) {
        pieces.push({
          ...piece.ctx,
          id: `${instanceId}:${start}`,
          startMs: start,
          endMs: segmentEnd,
          localDate: localDateKey(start, offset),
          tzOffsetMin: offset,
        });
      }
      start = segmentEnd;
    }
  }
  return pieces;
}

/**
 * Turns learner actions into study time (ADR 024).
 *
 * A stretch runs from the first action to the last. A pause up to `gapMs` is part
 * of it and is credited to the context that was on screen before the pause; a
 * longer pause ends the stretch at the last action, with bounded credit for
 * passive reading. Narration and streaming replies hold the stretch open.
 */
export function createStudyClock(
  options: IStudyClockOptions = {},
): IStudyClock {
  const gapMs = options.gapMs ?? STUDY_SESSION_GAP_MS;
  const now = options.now ?? Date.now;
  const tzOffsetMinutes = options.tzOffsetMinutes ?? deviceTzOffsetMinutes;
  const instanceId = options.instanceId ?? randomInstanceId();

  let open: IOpenPiece | null = null;
  let lastMs = 0;
  let held: { untilMs: number | null } | null = null;
  let closed: IRawPiece[] = [];

  const closeOpen = (endMs: number) => {
    if (open && endMs > open.startMs)
      closed.push({ ctx: open.ctx, startMs: open.startMs, endMs });
    open = null;
  };

  const idleEnd = (atMs: number) =>
    open?.ctx.surface === 'reader' ? Math.min(atMs, lastMs + gapMs) : lastMs;

  const openAt = (ctx: IStudyContext, atMs: number) => {
    open = { ctx, key: studyContextKey(ctx), startMs: atMs };
    lastMs = atMs;
  };

  /** A hold with a safety limit stops counting once the limit has passed. */
  const settle = (atMs: number) => {
    if (held && held.untilMs !== null && held.untilMs <= atMs) {
      lastMs = held.untilMs;
      closeOpen(lastMs);
      held = null;
    }
  };

  const monotonic = (atMs: number) => Math.max(atMs, lastMs);

  const action = (ctx: IStudyContext, atMs: number = now()) => {
    const t = monotonic(atMs);
    settle(t);
    if (!open) {
      openAt(ctx, t);
      return;
    }
    if (held) {
      // Time already counts; keep crediting what is playing.
      lastMs = t;
      return;
    }
    if (t - lastMs > gapMs) {
      closeOpen(idleEnd(t));
      openAt(ctx, t);
      return;
    }
    if (studyContextKey(ctx) !== open.key) {
      closeOpen(t);
      openAt(ctx, t);
      return;
    }
    lastMs = t;
  };

  return {
    action,

    hold(ctx, holdOptions = {}) {
      const t = monotonic(holdOptions.atMs ?? now());
      settle(t);
      const untilMs =
        holdOptions.maxMs === undefined ? null : t + holdOptions.maxMs;
      if (held && open && open.key === studyContextKey(ctx)) {
        held = { untilMs };
        lastMs = t;
        return;
      }
      if (held) {
        held = null;
        lastMs = t;
      }
      action(ctx, t);
      held = { untilMs };
    },

    release(atMs = now()) {
      const t = monotonic(atMs);
      settle(t);
      if (!held) return;
      held = null;
      lastMs = t;
      closeOpen(t);
    },

    pause(atMs = now()) {
      const t = monotonic(atMs);
      settle(t);
      if (held || !open) return;
      closeOpen(t - lastMs <= gapMs ? t : idleEnd(t));
    },

    drain(atMs = now()) {
      settle(atMs);
      const raw = closed;
      closed = [];
      if (open) {
        const end = held ? atMs : idleEnd(atMs);
        if (end - open.startMs >= MIN_PIECE_MS) {
          raw.push({ ctx: open.ctx, startMs: open.startMs, endMs: end });
          open.startMs = end;
        }
      }
      return toPieces(raw, instanceId, tzOffsetMinutes);
    },

    isOpen() {
      return open !== null || closed.length > 0;
    },
  };
}
