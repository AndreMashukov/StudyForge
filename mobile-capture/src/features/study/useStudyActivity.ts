import { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  studyContextKey,
  type IStudyContext,
  type StudySurface,
} from '@studyforge/client-data/studyClock';
import type { ArtifactType } from '@shared-types';
import { studyTime } from './studyTime';

/** Touches closer together than this count once. */
const THROTTLE_MS = 15_000;
/** A reply that never finishes must not count time forever. */
const DEFAULT_HOLD_LIMIT_MS = 10 * 60_000;

export interface IStudyActivityOptions {
  /** Time keeps counting without touches while this is true. */
  holdWhile?: boolean;
  holdLimitMs?: number;
}

export interface IStudyActivity {
  /** Spread on the screen's root view. */
  touchProps: { onTouchStartCapture: () => void };
  /** For actions that are not touches: a swipe handled by a gesture, a key. */
  markAction: () => void;
}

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
 * Tell the study clock what the learner is doing while this screen is open
 * (ADR 024). Pass null while there is nothing to credit time to.
 */
export function useStudyActivity(
  context: IStudyContext | null,
  options: IStudyActivityOptions = {},
): IStudyActivity {
  const { holdWhile = false, holdLimitMs } = options;
  const contextRef = useRef(context);
  const lastActionRef = useRef(0);
  const key = context ? studyContextKey(context) : null;

  useEffect(() => {
    contextRef.current = context;
  }, [context]);

  const markAction = useCallback(() => {
    const current = contextRef.current;
    if (!current) return;
    const at = Date.now();
    if (at - lastActionRef.current < THROTTLE_MS) return;
    lastActionRef.current = at;
    studyTime.action(current);
  }, []);

  useEffect(() => {
    const current = contextRef.current;
    if (!current) return;
    lastActionRef.current = 0;
    markAction();
    return () => {
      // Leaving the screen is the last thing the learner did there.
      studyTime.leave(current);
    };
  }, [key, markAction]);

  useEffect(() => {
    const current = contextRef.current;
    if (!current || !holdWhile) return;
    studyTime.hold(current, { maxMs: holdLimitMs ?? DEFAULT_HOLD_LIMIT_MS });
    return () => studyTime.release();
  }, [key, holdWhile, holdLimitMs]);

  return useMemo(
    () => ({ touchProps: { onTouchStartCapture: markAction }, markAction }),
    [markAction],
  );
}
