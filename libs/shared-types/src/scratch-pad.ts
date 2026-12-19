import { z } from 'zod';

/** One recall question and hidden answer tied to a lesson h2 section. */
export interface IScratchPad {
  sectionIndex: number;
  heading: string;
  question: string;
  answer: string;
  /** Questions replaced via Generate a different question; used to avoid repeats. */
  avoidedQuestions?: string[];
}

export interface RegenerateScratchPadQuestionRequest {
  documentId: string;
  sectionIndex: number;
  ruleIds?: string[];
}

export interface RegenerateScratchPadQuestionResponse {
  scratchPad: IScratchPad;
}

export interface ClearScratchPadAvoidedQuestionsRequest {
  documentId: string;
  sectionIndex: number;
}

export interface ClearScratchPadAvoidedQuestionsResponse {
  scratchPad: IScratchPad;
}

export interface EvaluateScratchPadAnswerRequest {
  documentId: string;
  sectionIndex: number;
  /**
   * The question the learner answered. The server refuses to grade if the pad now
   * holds a different one. Absent from app versions that predate this check.
   */
  question?: string;
  userAnswer: string;
  ruleIds?: string[];
}

export const SCRATCH_PAD_ANSWER_MAX_LENGTH = 10_000;

/** Error detail code when the pad's question is no longer the one answered. */
export const SCRATCH_PAD_QUESTION_CHANGED_CODE = 'SCRATCH_PAD_QUESTION_CHANGED';

/** A graded answer, as kept in the scratch pad's note. */
export const scratchPadAttemptSchema = z.object({
  /** Makes saving repeatable: a note holds each attempt once. */
  id: z.string().uuid(),
  question: z.string().min(1).max(SCRATCH_PAD_ANSWER_MAX_LENGTH),
  answer: z.string().min(1).max(SCRATCH_PAD_ANSWER_MAX_LENGTH),
  score: z.number().int().min(1).max(10),
  hint: z.string().max(SCRATCH_PAD_ANSWER_MAX_LENGTH).optional(),
});
export type IScratchPadAttempt = z.infer<typeof scratchPadAttemptSchema>;

export const evaluateScratchPadAnswerResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    score: z.number(),
    hint: z.string().optional(),
    /** Whether the answer reached Notes. Absent from servers that predate notes. */
    note: z
      .discriminatedUnion('status', [
        z.object({ status: z.literal('saved'), noteId: z.string() }),
        /** Send `attempt` to `saveScratchPadAnswer` to retry without regrading. */
        z.object({
          status: z.literal('failed'),
          attempt: scratchPadAttemptSchema,
        }),
      ])
      .optional(),
  }),
});
export type EvaluateScratchPadAnswerResponse = z.infer<
  typeof evaluateScratchPadAnswerResponseSchema
>['data'];

export const saveScratchPadAnswerRequestSchema = z.object({
  documentId: z.string().min(1),
  sectionIndex: z.number().int().min(0),
  attempt: scratchPadAttemptSchema,
});
export type SaveScratchPadAnswerRequest = z.infer<
  typeof saveScratchPadAnswerRequestSchema
>;

export const saveScratchPadAnswerResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({ noteId: z.string() }),
});
export type SaveScratchPadAnswerResponse = z.infer<
  typeof saveScratchPadAnswerResponseSchema
>['data'];
