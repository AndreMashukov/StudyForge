import { logger } from 'firebase-functions/v2';
import { z } from 'zod';
import { JsonSanitizer } from '@study-forge/backend-llm/llm/json-sanitizer';
import type { DiagramQuizGenerationResponse } from '@study-forge/backend-llm/llm';
import { buildIndexBatches, mapWithConcurrency } from '@study-forge/backend-llm/llm/concurrency';

export { mapWithConcurrency };

export const DEFAULT_DIAGRAM_QUIZ_QUESTION_COUNT = 5;
export const DIAGRAM_BATCH_SIZE = 2;
export const DIAGRAM_BATCH_MAX_SIZE = 3;
export const DIAGRAM_BATCH_CONCURRENCY = 2;

const knowledgeSchema = z.object({
  subjectName: z.string().min(1),
  knowledgeDomainName: z.string().min(1),
  topicTags: z.array(z.string().min(1)).min(1).max(5),
});

const questionPlanFields = z.object({
  question: z.string().min(1),
  correctAnswer: z.number().int().min(0),
  optionPlans: z.array(z.string().min(1)),
  hint: z.string().min(1),
  knowledge: knowledgeSchema,
});

/**
 * Some models list the wrong options twice: [right, a, b, c, a, b, c]. Drop the
 * exact copies, and keep `correctAnswer` on the option it named.
 */
function dropRepeatedOptionPlans(
  plan: z.infer<typeof questionPlanFields>
): z.infer<typeof questionPlanFields> {
  if (plan.optionPlans.length <= 4) {
    return plan;
  }
  const optionPlans = [...new Set(plan.optionPlans)];
  return {
    ...plan,
    optionPlans,
    correctAnswer: optionPlans.indexOf(plan.optionPlans[plan.correctAnswer]),
  };
}

export const diagramQuizQuestionPlanSchema = questionPlanFields
  .transform(dropRepeatedOptionPlans)
  .pipe(
    questionPlanFields.extend({
      correctAnswer: z.number().int().min(0).max(3),
      optionPlans: z.array(z.string().min(1)).length(4),
    })
  );

export const diagramQuizQuestionPlanResponseSchema = z.object({
  title: z.string().min(1),
  questions: z.array(diagramQuizQuestionPlanSchema).min(1).max(8),
});

export const diagramQuizDiagramBatchResponseSchema = z.object({
  questions: z.array(
    z.object({
      index: z.number().int().min(0),
      diagrams: z.array(z.string().min(1)).length(4),
    })
  ).min(1),
});

export type IDiagramQuizQuestionPlan = z.infer<typeof diagramQuizQuestionPlanSchema>;
export type IDiagramQuizQuestionPlanResponse = z.infer<typeof diagramQuizQuestionPlanResponseSchema>;
export type IDiagramQuizDiagramBatchResponse = z.infer<typeof diagramQuizDiagramBatchResponseSchema>;

/**
 * The model answered, but not with JSON that fits the quiz. The message is saved
 * on the quiz and shown to the learner, so the details only go to the log.
 */
export class DiagramQuizResponseError extends Error {
  constructor() {
    super('The AI returned a quiz in the wrong format. Please generate it again.');
    this.name = 'DiagramQuizResponseError';
  }
}

export function assertFourStringTuple(values: readonly string[], label: string): [string, string, string, string] {
  if (values.length !== 4 || values.some((value) => !value)) {
    throw new Error(`${label} must contain exactly 4 non-empty strings`);
  }
  return [values[0], values[1], values[2], values[3]];
}

function sanitizeAndParseJson(raw: string): unknown {
  let cleaned = JsonSanitizer.initialCleanup(raw);
  cleaned = JsonSanitizer.sanitizeJsonText(cleaned);
  cleaned = JsonSanitizer.applyComprehensiveCleanup(cleaned);
  cleaned = JsonSanitizer.applyStateBased(cleaned);
  cleaned = JsonSanitizer.escapeLatexBackslashes(cleaned);
  try {
    return JSON.parse(cleaned);
  } catch (error) {
    JsonSanitizer.logParsingError(error, raw, cleaned);
    return JsonSanitizer.tryFallbackParsing(cleaned);
  }
}

function describeParseFailure(error: unknown): string {
  if (error instanceof z.ZodError) {
    return z.prettifyError(error);
  }
  return error instanceof Error ? error.message : String(error);
}

function parseResponse<T>(raw: string, schema: z.ZodType<T>): T {
  try {
    return schema.parse(sanitizeAndParseJson(raw));
  } catch (error) {
    logger.warn('Diagram quiz response does not fit the expected format', {
      reason: describeParseFailure(error),
    });
    throw new DiagramQuizResponseError();
  }
}

export function parseDiagramQuizQuestionPlanResponse(raw: string): IDiagramQuizQuestionPlanResponse {
  return parseResponse(raw, diagramQuizQuestionPlanResponseSchema);
}

export function parseDiagramQuizDiagramBatchResponse(raw: string): IDiagramQuizDiagramBatchResponse {
  return parseResponse(raw, diagramQuizDiagramBatchResponseSchema);
}

/** Split question indexes into batches of 2, merging a lone remainder into the previous batch when possible. */
export function buildDiagramQuestionBatches(questionCount: number): number[][] {
  return buildIndexBatches(questionCount, DIAGRAM_BATCH_SIZE, DIAGRAM_BATCH_MAX_SIZE);
}

export function mergeQuestionPlansWithDiagramBatches(
  planResponse: IDiagramQuizQuestionPlanResponse,
  batchResponses: IDiagramQuizDiagramBatchResponse[]
): DiagramQuizGenerationResponse {
  const diagramsByIndex = new Map<number, [string, string, string, string]>();

  for (const batch of batchResponses) {
    for (const item of batch.questions) {
      if (diagramsByIndex.has(item.index)) {
        throw new Error(`Duplicate diagram batch result for question index ${item.index}`);
      }
      diagramsByIndex.set(
        item.index,
        assertFourStringTuple(item.diagrams, `Question ${item.index} diagrams`)
      );
    }
  }

  const questions = planResponse.questions.map((plan, questionIndex) => {
    const diagrams = diagramsByIndex.get(questionIndex);
    if (!diagrams) {
      throw new Error(`Missing diagrams for question index ${questionIndex}`);
    }

    return {
      question: plan.question,
      diagrams: [...diagrams],
      correctAnswer: plan.correctAnswer,
      hint: plan.hint,
      knowledge: plan.knowledge,
    };
  });

  return {
    title: planResponse.title,
    questions,
  };
}

