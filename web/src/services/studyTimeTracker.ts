import { z } from 'zod';
import {
  createStudyClock,
  parseStudyPieces,
  recordStudyPiecesInFirestore,
  studyContextKey,
  type IStudyClock,
  type IStudyContext,
  type IStudyHoldOptions,
  type IStudyPiece,
} from '@studyforge/client-data';
import { auth } from '../config/firebase';

const OUTBOX_KEY = 'studyforge.web.studyTimeOutbox.v1';
/** Study time that could not be sent for this long is dropped. */
const MAX_AGE_MS = 7 * 24 * 60 * 60_000;
const MAX_ATTEMPTS = 10;
const MAX_QUEUED_PIECES = 800;
const DRAIN_INTERVAL_MS = 2 * 60_000;

const outboxSchema = z.object({
  v: z.literal(1),
  entries: z.array(
    z.object({
      userId: z.string(),
      attempts: z.number(),
      pieces: z.array(z.unknown()),
    }),
  ),
});

interface IOutboxEntry {
  userId: string;
  attempts: number;
  pieces: IStudyPiece[];
}

export interface IStudyTimeTrackerDeps {
  clock?: IStudyClock;
  readOutbox: () => string | null;
  writeOutbox: (value: string) => void;
  send: (userId: string, pieces: IStudyPiece[]) => Promise<void>;
  getUserId: () => string | undefined;
  onSaved?: (userId: string) => void;
  now?: () => number;
}

export interface IStudyTimeTracker {
  action(ctx: IStudyContext): void;
  hold(ctx: IStudyContext, options?: IStudyHoldOptions): void;
  release(ctx: IStudyContext): void;
  /** End the current interval when the tab is hidden or closed. */
  pause(): void;
  /** The learner left the page: credit the time up to now and forget what was open. */
  leave(ctx: IStudyContext): void;
  /** Take the time so far, queue it on this device, then send what is queued. */
  flush(): Promise<void>;
  /** Pieces waiting on this device. */
  queuedPieces(): number;
  hasPending(): boolean;
  subscribe(listener: () => void): () => void;
}

/**
 * App-wide study time on web (ADR 024). One clock for the whole app: pages tell it
 * what the learner is doing, and it saves the result every couple of minutes. Saved
 * time is queued in localStorage first, so closing the tab or losing the
 * connection does not lose it; the next load sends what is left.
 */
export function createStudyTimeTracker(
  deps: IStudyTimeTrackerDeps,
): IStudyTimeTracker {
  const clock = deps.clock ?? createStudyClock();
  const now = deps.now ?? Date.now;
  let contextKey: string | null = null;
  let holdKey: string | null = null;
  let inFlight: Promise<void> | null = null;
  let sendAgain = false;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());

  const readEntries = (): IOutboxEntry[] => {
    try {
      const raw = deps.readOutbox();
      if (!raw) return [];
      const parsed = outboxSchema.safeParse(JSON.parse(raw));
      if (!parsed.success) return [];
      return parsed.data.entries
        .map((entry) => ({ ...entry, pieces: parseStudyPieces(entry.pieces) }))
        .filter((entry) => entry.pieces.length > 0);
    } catch {
      return [];
    }
  };

  const writeEntries = (entries: IOutboxEntry[]) => {
    try {
      deps.writeOutbox(JSON.stringify({ v: 1, entries }));
      notify();
    } catch {
      // Storage can be full or blocked; study time then only lives in memory.
    }
  };

  const isFresh = (piece: IStudyPiece) => now() - piece.endMs < MAX_AGE_MS;

  const queueDrained = () => {
    const userId = deps.getUserId();
    const pieces = clock.drain();
    if (!userId || pieces.length === 0) return;
    const entries = readEntries();
    entries.push({ userId, attempts: 0, pieces });
    let total = 0;
    const kept: IOutboxEntry[] = [];
    for (const entry of [...entries].reverse()) {
      const room = MAX_QUEUED_PIECES - total;
      if (room <= 0) break;
      const pieces = entry.pieces.filter(isFresh).slice(-room);
      total += pieces.length;
      if (pieces.length > 0) kept.unshift({ ...entry, pieces });
    }
    writeEntries(kept);
  };

  const sendQueued = async () => {
    const userId = deps.getUserId();
    if (!userId) return;
    let saved = false;
    for (const entry of readEntries()) {
      if (deps.getUserId() !== userId) break;
      if (entry.userId !== userId) continue;
      let failed = false;
      try {
        await deps.send(entry.userId, entry.pieces);
        saved = true;
      } catch {
        failed = true;
      }
      const remaining = readEntries().filter(
        (other) => !sameEntry(other, entry),
      );
      if (failed && entry.attempts + 1 < MAX_ATTEMPTS)
        remaining.push({ ...entry, attempts: entry.attempts + 1 });
      writeEntries(remaining);
    }
    if (saved) deps.onSaved?.(userId);
  };

  const flush = (): Promise<void> => {
    // Queue synchronously so a closing tab still keeps what it has.
    queueDrained();
    notify();
    if (inFlight) {
      sendAgain = true;
      return inFlight;
    }
    inFlight = (async () => {
      try {
        do {
          sendAgain = false;
          await sendQueued();
        } while (sendAgain);
      } finally {
        inFlight = null;
      }
    })();
    return inFlight;
  };

  const pause = () => {
    if (holdKey) clock.release();
    clock.pause();
    contextKey = null;
    holdKey = null;
    void flush();
  };

  return {
    action(ctx) {
      const key = studyContextKey(ctx);
      if (holdKey && holdKey !== key) return;
      contextKey = key;
      clock.action(ctx);
    },
    hold(ctx, options) {
      contextKey = studyContextKey(ctx);
      holdKey = contextKey;
      clock.hold(ctx, options);
    },
    release(ctx) {
      if (holdKey !== studyContextKey(ctx)) return;
      clock.release();
      holdKey = null;
      contextKey = null;
      void flush();
    },
    pause,
    leave(ctx) {
      if (contextKey === studyContextKey(ctx)) pause();
    },
    flush,
    queuedPieces() {
      return readEntries().reduce((sum, entry) => sum + entry.pieces.length, 0);
    },
    hasPending() {
      const userId = deps.getUserId();
      return Boolean(
        userId && readEntries().some((entry) => entry.userId === userId),
      );
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function sameEntry(a: IOutboxEntry, b: IOutboxEntry): boolean {
  return (
    a.userId === b.userId &&
    a.pieces.length === b.pieces.length &&
    a.pieces.every((piece, index) => piece.id === b.pieces[index]?.id)
  );
}

function readLocalStorage(): string | null {
  try {
    return window.localStorage.getItem(OUTBOX_KEY);
  } catch {
    return null;
  }
}

function writeLocalStorage(value: string): void {
  try {
    window.localStorage.setItem(OUTBOX_KEY, value);
  } catch {
    // Blocked or full: nothing more to do.
  }
}

let onStudyTimeSaved: ((userId: string) => void) | undefined;

export const studyTimeTracker = createStudyTimeTracker({
  readOutbox: readLocalStorage,
  writeOutbox: writeLocalStorage,
  send: recordStudyPiecesInFirestore,
  getUserId: () => auth.currentUser?.uid,
  onSaved: (userId) => onStudyTimeSaved?.(userId),
});

let attached = false;

/** Save on a timer, when the tab is hidden or closed, and when the device is back online. */
export function attachStudyTimeTracker(
  onSaved: (userId: string) => void,
): void {
  if (attached || typeof window === 'undefined') return;
  attached = true;
  onStudyTimeSaved = onSaved;
  const save = () => void studyTimeTracker.flush();
  window.setInterval(save, DRAIN_INTERVAL_MS);
  window.addEventListener('pagehide', studyTimeTracker.pause);
  window.addEventListener('online', save);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      studyTimeTracker.pause();
    }
  });
  // Anything left from an earlier visit: sent now, and again once sign-in is restored.
  save();
  auth.onAuthStateChanged(save);
}
