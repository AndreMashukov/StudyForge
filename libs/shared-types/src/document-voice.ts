import { z } from 'zod';

export const DOCUMENT_VOICE_MAX_DURATION_SECONDS = 300;
export const DOCUMENT_VOICE_QUIZ_LENGTH = 3;
export const DOCUMENT_VOICE_QUIZ_START_TOOL = 'startVoiceQuiz';
export const DOCUMENT_VOICE_QUIZ_PROGRESS_TOOL = 'recordVoiceQuizProgress';

const documentVoiceQuizAnswerSchema = z.object({
  questionNumber: z.number().int().min(1).max(DOCUMENT_VOICE_QUIZ_LENGTH),
  topic: z.string().trim().min(1).max(120).describe('Short concept label.'),
  outcome: z.enum(['understood', 'review']),
  feedback: z
    .string()
    .trim()
    .min(1)
    .max(320)
    .describe(
      'One sentence about what they got right or the key idea to review.',
    ),
  sectionHeading: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .optional()
    .describe('Exact heading from the source when available.'),
});

export const documentVoiceQuizProgressSchema = z.object({
  answers: z
    .array(documentVoiceQuizAnswerSchema)
    .min(1)
    .max(DOCUMENT_VOICE_QUIZ_LENGTH)
    .refine(
      (answers) =>
        new Set(answers.map((answer) => answer.questionNumber)).size ===
        answers.length,
    ),
});

export type DocumentVoiceQuizAnswer = z.infer<
  typeof documentVoiceQuizAnswerSchema
>;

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
  quizEnabled?: true;
}

export const startDocumentVoiceSessionResponseSchema = z.object({
  success: z.literal(true),
  callId: z.string().uuid(),
  joinUrl: z
    .string()
    .regex(/^https:\/\/(?:[a-z0-9-]+\.)+daily\.co(?:[/?#]|$)/i),
  meetingToken: z.string().min(1).optional(),
  partialDocument: z.boolean(),
  quizEnabled: z.literal(true).optional(),
}) satisfies z.ZodType<IStartDocumentVoiceSessionResponse>;
