import {
  createStudyClock,
  studyContextKey,
  type IStudyClock,
  type IStudyContext,
  type IStudyHoldOptions,
  type IStudyPiece,
} from '@studyforge/client-data/studyClock';

export interface IStudyTimeSessionDeps {
  clock?: IStudyClock;
  /** Queue pieces for sending; the outbox keeps them until Firestore accepts them. */
  enqueue: (userId: string, pieces: IStudyPiece[]) => Promise<void>;
  getUserId: () => string | undefined;
}

export interface IStudyTimeSession {
  action(ctx: IStudyContext): void;
  hold(ctx: IStudyContext, options?: IStudyHoldOptions): void;
  release(atMs?: number): void;
  /** The learner is still on the screen: keep the current context alive. */
  touch(): void;
  /** The learner left the screen: credit the time so far and forget it. */
  leave(ctx: IStudyContext): void;
  /** The app went to the background: close the current study interval. */
  pause(): void;
  /** Hand the time so far to the outbox. */
  save(): Promise<void>;
}

/**
 * Mobile study time (ADR 024): screens tell it what the learner is doing and
 * it hands closed time to the telemetry outbox, which survives app restarts.
 */
export function createStudyTimeSession(
  deps: IStudyTimeSessionDeps,
): IStudyTimeSession {
  const clock = deps.clock ?? createStudyClock();
  let lastContext: IStudyContext | null = null;

  const save = async () => {
    const pieces = clock.drain();
    const userId = deps.getUserId();
    // Time earned while signed out cannot be attributed to anyone.
    if (!userId || pieces.length === 0) return;
    await deps.enqueue(userId, pieces);
  };

  return {
    action(ctx) {
      lastContext = ctx;
      clock.action(ctx);
    },
    hold(ctx, options) {
      clock.hold(ctx, options);
    },
    release(atMs) {
      clock.release(atMs);
    },
    touch() {
      if (lastContext) clock.action(lastContext);
    },
    leave(ctx) {
      if (!lastContext || studyContextKey(lastContext) !== studyContextKey(ctx))
        return;
      clock.pause();
      lastContext = null;
      void save();
    },
    pause() {
      clock.pause();
    },
    save,
  };
}
