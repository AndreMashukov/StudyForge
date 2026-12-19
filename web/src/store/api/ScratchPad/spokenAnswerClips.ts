import type { ISpokenAnswerClip } from '@studyforge/client-data/scratch-pad/spokenAnswerController';

/**
 * Recordings being sent, kept outside Redux. Mutation arguments are copied into
 * actions, which Redux DevTools keeps, and recordings must not be kept (ADR 026).
 */
const clips = new Map<string, ISpokenAnswerClip>();

export function holdSpokenAnswerClip(clip: ISpokenAnswerClip): string {
  const clipId = crypto.randomUUID();
  clips.set(clipId, clip);
  return clipId;
}

export function readSpokenAnswerClip(clipId: string): ISpokenAnswerClip {
  const clip = clips.get(clipId);
  if (!clip) throw new Error('The recording is gone');
  return clip;
}

export function dropSpokenAnswerClip(clipId: string): void {
  clips.delete(clipId);
}
