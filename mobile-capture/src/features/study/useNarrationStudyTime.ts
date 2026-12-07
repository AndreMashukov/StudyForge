import { useEffect, useRef } from 'react';
import type { IStudyContext } from '@studyforge/client-data/studyClock';
import type { NarrationPlayerStatus } from '../narration/useNarrationPlayer';
import { narrationHeldUntil, type INarrationHold } from './narrationHeldUntil';
import { studyTime } from './studyTime';

/** Listening can run for hours with the screen locked; the clock still caps one piece. */
const HOLD_LIMIT_MS = 4 * 60 * 60_000;

/**
 * Credit narration listening as study time (ADR 024): time counts while the audio
 * plays, whether or not the learner touches the phone, and ends when it pauses.
 */
export function useNarrationStudyTime(params: {
  context: IStudyContext | null;
  status: NarrationPlayerStatus;
  positionMs: number;
  rate: number;
}): void {
  const { context, status, positionMs, rate } = params;
  const positionRef = useRef(positionMs);
  const rateRef = useRef(rate);
  const holdRef = useRef<INarrationHold | null>(null);
  const playing = status === 'playing';

  useEffect(() => {
    positionRef.current = positionMs;
    rateRef.current = rate;
  }, [positionMs, rate]);

  useEffect(() => {
    if (!context || !playing) return;
    const hold: INarrationHold = {
      startedAtMs: Date.now(),
      startPositionMs: positionRef.current,
      rate: rateRef.current,
    };
    holdRef.current = hold;
    studyTime.hold(context, { maxMs: HOLD_LIMIT_MS });
    return () => {
      holdRef.current = null;
      studyTime.release(
        narrationHeldUntil(hold, positionRef.current, Date.now()),
      );
    };
  }, [context, playing]);
}
