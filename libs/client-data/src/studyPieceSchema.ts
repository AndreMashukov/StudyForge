import { z } from 'zod';
import type { IStudyPiece } from './studyClock';

/** For queues that keep pieces between launches (web localStorage, mobile outbox). */
export const studyPieceSchema = z.object({
  id: z.string(),
  surface: z.enum(['player', 'reader', 'review', 'chat', 'narration']),
  artifactId: z.string().optional(),
  artifactType: z
    .enum([
      'document',
      'quiz',
      'flashcardSet',
      'slideDeck',
      'diagramQuiz',
      'sequenceQuiz',
      'matchQuiz',
    ])
    .optional(),
  directoryId: z.string().optional(),
  startMs: z.number().finite(),
  endMs: z.number().finite(),
  localDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  tzOffsetMin: z.number().finite(),
});

/** Pieces that parse; anything else in the stored value is dropped. */
export function parseStudyPieces(value: unknown): IStudyPiece[] {
  if (!Array.isArray(value)) return [];
  const pieces: IStudyPiece[] = [];
  for (const item of value) {
    const parsed = studyPieceSchema.safeParse(item);
    if (parsed.success && parsed.data.endMs > parsed.data.startMs)
      pieces.push(parsed.data);
  }
  return pieces;
}
