import { useEffect, useRef, type RefObject } from 'react';
import {
  studyContextKey,
  type IStudyContext,
  type StudySurface,
} from '@studyforge/client-data';
import type { ArtifactType } from '@shared-types';
import { studyTimeTracker } from '../services/studyTimeTracker';

/** Input closer together than this counts once; the clock only needs to know the learner is there. */
const THROTTLE_MS = 15_000;

/** A reply that never finishes must not count time forever. */
const HOLD_LIMIT_MS = 10 * 60_000;

export interface IStudyActivityOptions {
  /** Only input inside this element counts (a panel over another page). Defaults to the whole page. */
  target?: RefObject<HTMLElement | null>;
  /** Time keeps counting without input while this is true (a chat reply streaming). */
  holdWhile?: boolean;
}

/** A study context for an artifact page, or null until the artifact and its folder are known. */
export function artifactStudyContext(
  surface: StudySurface,
  artifactType: ArtifactType,
  artifactId: string | undefined,
  directoryId: string | undefined,
): IStudyContext | null {
  return artifactId && directoryId
    ? { surface, artifactType, artifactId, directoryId }
    : null;
}

/**
 * Tell the study clock what the learner is doing while this page is open
 * (ADR 024). Pass null while there is nothing to credit time to.
 */
export function useStudyActivity(
  context: IStudyContext | null,
  options: IStudyActivityOptions = {},
): void {
  const { target, holdWhile = false } = options;
  const contextRef = useRef(context);
  contextRef.current = context;
  const key = context ? studyContextKey(context) : null;

  useEffect(() => {
    const current = contextRef.current;
    if (!current) return;
    const scope: HTMLElement | Document | null = target
      ? target.current
      : document;
    if (!scope) return;

    let lastTouch = 0;
    const touch = (event?: Event) => {
      if (document.visibilityState !== 'visible') return;
      if (
        !target &&
        event?.target instanceof Element &&
        event.target.closest('[data-study-panel]')
      ) {
        return;
      }
      const at = Date.now();
      if (at - lastTouch < THROTTLE_MS) return;
      lastTouch = at;
      studyTimeTracker.action(current);
    };
    const handleVisibility = () => {
      lastTouch = 0;
      touch();
    };

    touch();
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
    for (const name of events)
      scope.addEventListener(name, touch, { passive: true });
    // Scrolling does not bubble, so listen in the capture phase.
    scope.addEventListener('scroll', touch, { capture: true, passive: true });
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      for (const name of events) scope.removeEventListener(name, touch);
      scope.removeEventListener('scroll', touch, { capture: true });
      document.removeEventListener('visibilitychange', handleVisibility);
      studyTimeTracker.leave(current);
    };
    // The target ref is stable; the context is read through its ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => {
    const current = contextRef.current;
    if (!current || !holdWhile) return;
    const holdWhenVisible = () => {
      if (document.visibilityState === 'visible') {
        studyTimeTracker.hold(current, { maxMs: HOLD_LIMIT_MS });
      }
    };
    holdWhenVisible();
    document.addEventListener('visibilitychange', holdWhenVisible);
    return () => {
      document.removeEventListener('visibilitychange', holdWhenVisible);
      studyTimeTracker.release(current);
    };
  }, [key, holdWhile]);
}
