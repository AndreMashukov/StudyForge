import { z } from 'zod';

export const voiceStudyNoteMetadataSchema = z.object({
  documentId: z.string().min(1),
  documentTitle: z.string(),
  directoryId: z.string().min(1).nullable(),
  /** When the call ended, or the latest scratch pad answer was saved. */
  endedAt: z.string().datetime(),
  /** Absent on Voice Study transcripts. */
  kind: z.literal('scratchPad').optional(),
  /** Lesson section heading of a scratch pad note. */
  heading: z.string().optional(),
});

export interface IVoiceStudyNoteSummary
  extends z.infer<typeof voiceStudyNoteMetadataSchema> {
  id: string;
}

export interface IVoiceStudyNote extends IVoiceStudyNoteSummary {
  html: string;
}
