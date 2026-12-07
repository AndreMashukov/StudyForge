export interface INarrationHold {
  startedAtMs: number;
  startPositionMs: number;
  rate: number;
}

/**
 * When a narration stopped being listened to. The clock reading can be late when
 * the phone is locked (the app wakes up after the audio ended), so the audio's own
 * progress sets the end: the position advanced, at the playback rate, is time heard.
 */
export function narrationHeldUntil(
  hold: INarrationHold,
  endPositionMs: number,
  nowMs: number,
): number {
  const heardMs = Math.max(0, endPositionMs - hold.startPositionMs);
  const rate = hold.rate > 0 ? hold.rate : 1;
  return Math.min(nowMs, hold.startedAtMs + heardMs / rate);
}
