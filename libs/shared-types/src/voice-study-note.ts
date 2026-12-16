import { z } from 'zod';

export const voiceStudyNoteMetadataSchema = z.object({
  documentId: z.string().min(1),
  documentTitle: z.string(),
  directoryId: z.string().min(1).nullable(),
  endedAt: z.string().datetime(),
});

export interface IVoiceStudyNoteSummary
  extends z.infer<typeof voiceStudyNoteMetadataSchema> {
  id: string;
}

export interface IVoiceStudyNote extends IVoiceStudyNoteSummary {
  html: string;
}
