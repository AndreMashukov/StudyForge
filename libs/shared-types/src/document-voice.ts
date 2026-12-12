import { z } from 'zod';

export const startDocumentVoiceSessionRequestSchema = z.object({
  documentId: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .refine(
      (id) => id !== '.' && id !== '..' && !id.includes('/'),
      'Invalid document ID',
    ),
});

export type StartDocumentVoiceSessionRequest = z.infer<
  typeof startDocumentVoiceSessionRequestSchema
>;

export interface IStartDocumentVoiceSessionResponse {
  success: true;
  callId: string;
  joinUrl: string;
  meetingToken?: string;
  partialDocument: boolean;
}
