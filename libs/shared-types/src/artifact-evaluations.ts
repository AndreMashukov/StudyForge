import { z } from 'zod';

export const ARTIFACT_EVALUATION_RUBRIC = 'diagram-quiz-v4';
export const DEFAULT_ARTIFACT_RUBRIC_MODEL =
  'nvidia/nemotron-3.5-super-vl:free';

const rubricModelSchema = z
  .string()
  .trim()
  .max(160)
  .regex(
    /^[\w~.-]+\/[\w.-]+(?::[\w.-]+)*$/,
    'Enter an OpenRouter model ID such as provider/model:free.',
  );

/** Shared identity for automatic requests and historical backfills. */
export function artifactEvaluationIdentity(
  userId: string,
  recordId: string,
  jobId?: string,
): string {
  return `${userId}/${jobId || `record:${recordId}`}/${ARTIFACT_EVALUATION_RUBRIC}`;
}
export const ARTIFACT_EVALUATIONS_COLLECTION = 'artifactEvaluations';
export const ARTIFACT_EVALUATION_SETTINGS_DOCUMENT =
  'artifactEvaluationSettings';

export const artifactEvaluationSettingsSchema = z.object({
  enabled: z.boolean(),
  judgeModel: z.string().regex(/^langchain\/raven-1(?::free)?$/),
  rubricModel: rubricModelSchema.default(DEFAULT_ARTIFACT_RUBRIC_MODEL),
  maxDailyRequests: z.number().int().min(3).max(10000),
  extendTraceRetention: z.boolean().default(false),
});
export type IArtifactEvaluationSettings = z.infer<
  typeof artifactEvaluationSettingsSchema
>;
export const DEFAULT_ARTIFACT_EVALUATION_SETTINGS: IArtifactEvaluationSettings =
  {
    enabled: false,
    judgeModel: 'langchain/raven-1:free',
    rubricModel: DEFAULT_ARTIFACT_RUBRIC_MODEL,
    maxDailyRequests: 100,
    extendTraceRetention: false,
  };

export const artifactEvaluationStatusSchema = z.enum([
  'queued',
  'running',
  'deferred',
  'completed',
  'partial',
  'failed',
  'skipped',
]);
export const artifactEvaluationVerdictSchema = z.enum([
  'pass',
  'review',
  'blocker',
  'unavailable',
]);
export const artifactEvaluationSourceSupportSchema = z.enum(['explicit', 'inferred', 'unsupported', 'unclear']);

export const artifactEvaluationFindingSchema = z.object({
  questionIndex: z.number().int().nonnegative(),
  explanation: z.string(),
  optionExcerpts: z.array(z.object({
    option: z.enum(['A', 'B', 'C', 'D']),
    excerpt: z.string(),
  })),
  questionExcerpt: z.string().optional(),
  sourceExcerpt: z.string().optional(),
  instructionExcerpt: z.string().optional(),
});
export type IArtifactEvaluationFinding = z.infer<typeof artifactEvaluationFindingSchema>;

export const artifactEvaluationSourceAssessmentSchema = z.object({
  questionIndex: z.number().int().nonnegative(),
  support: artifactEvaluationSourceSupportSchema,
  sourceExcerpt: z.string().optional(),
  explanation: z.string().optional(),
});
export type IArtifactEvaluationSourceAssessment = z.infer<typeof artifactEvaluationSourceAssessmentSchema>;

/** Why a rubric check could not be settled for a question. */
export const artifactEvaluationUnclearReasonSchema = z.enum([
  'quote_not_found',
  'evidence_missing',
  'reviewer_unsure',
  'contradiction',
  'no_answer',
  'context_missing',
]);
export type ArtifactEvaluationUnclearReason = z.infer<
  typeof artifactEvaluationUnclearReasonSchema
>;

export const artifactEvaluationAnswerSchema = z.object({
  choice: z.string(),
  confidence: z.number().min(0).max(1).nullable(),
  findings: z.array(artifactEvaluationFindingSchema).optional(),
  unclearReasons: z
    .array(
      z.object({
        questionIndex: z.number().int().nonnegative(),
        reason: artifactEvaluationUnclearReasonSchema,
        /** The reviewer's text that could not be matched. */
        quote: z.string().optional(),
      }),
    )
    .optional(),
  evidence: z.array(
    z.object({
      step: z.string(),
      runId: z.string().optional(),
      questionIndex: z.number().int().nonnegative().optional(),
    }),
  ),
});
export type IArtifactEvaluationAnswer = z.infer<
  typeof artifactEvaluationAnswerSchema
>;
export const artifactEvaluationQuestionSchema = z.object({
  questionIndex: z.number().int().nonnegative(),
  storedAnswer: z.string(),
  answer: artifactEvaluationAnswerSchema,
  matches: z.boolean(),
});
export type IArtifactEvaluationQuestion = z.infer<
  typeof artifactEvaluationQuestionSchema
>;
export const artifactEvaluationGateSchema = z.object({
  gateId: z.string(),
  message: z.string().optional(),
  severity: z.enum(['warning', 'blocker']),
  path: z.string().optional(),
});
export const artifactEvaluationResultSchema = z.object({
  verdict: artifactEvaluationVerdictSchema,
  traceId: z.string().optional(),
  traceProjectId: z.string().optional(),
  traceUrl: z.string().optional(),
  traceStatus: z.enum(['available', 'missing', 'error']),
  sourceStatus: z.enum(['original', 'current', 'partial', 'missing']),
  sourceHash: z.string().optional(),
  quizHash: z.string().optional(),
  generationModel: z.string().optional(),
  agentModel: z.string().optional(),
  generationDurationMs: z.number().nonnegative().optional(),
  trajectorySteps: z
    .array(
      z.object({
        name: z.string(),
        runId: z.string(),
        status: z.enum(['completed', 'error', 'unknown']),
        durationMs: z.number().nonnegative().optional(),
        gateBlockers: z.number().int().nonnegative().optional(),
        gateWarnings: z.number().int().nonnegative().optional(),
        criticVerdict: z.string().optional(),
        outcome: z.string().optional(),
      }),
    )
    .optional(),
  questionCount: z.number().int().nonnegative(),
  optionCount: z.number().int().nonnegative(),
  gateFailures: z.array(artifactEvaluationGateSchema),
  sanitizerChanged: z.boolean(),
  gatesChecked: z.boolean(),
  questions: z.array(artifactEvaluationQuestionSchema),
  quality: z.record(z.string(), artifactEvaluationAnswerSchema),
  sourceAssessments: z.array(artifactEvaluationSourceAssessmentSchema).optional(),
  rubricModel: z.string().optional(),
  trajectory: z.record(z.string(), artifactEvaluationAnswerSchema),
  inputTokens: z.number().int().nonnegative(),
  issues: z.array(z.string()),
});
export type IArtifactEvaluationResult = z.infer<
  typeof artifactEvaluationResultSchema
>;

export const artifactEvaluationSchema = z.object({
  artifactKind: z.literal('diagramQuiz'),
  userId: z.string().min(1),
  recordId: z.string().min(1),
  jobId: z.string().optional(),
  generationStatus: z.enum(['completed', 'failed']),
  rubricVersion: z.string(),
  status: artifactEvaluationStatusSchema,
  createdAt: z.string(),
  generationAt: z.string(),
  updatedAt: z.string(),
  attempts: z.number().int().nonnegative(),
  model: z.string().optional(),
  rubricModel: rubricModelSchema.optional(),
  leaseUntil: z.number().optional(),
  executionId: z.string().optional(),
  retryAfter: z.number().optional(),
  lastError: z.string().optional(),
  previousEvaluationId: z.string().optional(),
  feedbackStatus: z
    .enum(['pending', 'published', 'failed', 'exhausted', 'not_applicable'])
    .optional(),
  feedbackAttempts: z.number().int().nonnegative().optional(),
  feedbackLeaseUntil: z.number().optional(),
  feedbackExecutionId: z.string().optional(),
  feedbackRetryAfter: z.number().optional(),
  questionReviews: z
    .record(
      z.string(),
      z.object({
        verdict: z.enum([
          'key_correct',
          'key_incorrect',
          'ambiguous',
          'insufficient',
        ]),
        note: z.string(),
        reviewedBy: z.string(),
        reviewedAt: z.string(),
      }),
    )
    .optional(),
  result: artifactEvaluationResultSchema.optional(),
  review: z
    .object({
      verdict: z.enum(['confirmed', 'dismissed', 'needs_review']),
      note: z.string(),
      reviewedBy: z.string(),
      reviewedAt: z.string(),
    })
    .optional(),
});
export type IArtifactEvaluation = z.infer<typeof artifactEvaluationSchema>;

export function parseArtifactEvaluationSettings(
  value: unknown,
): IArtifactEvaluationSettings {
  return (
    artifactEvaluationSettingsSchema.safeParse(value).data ??
    DEFAULT_ARTIFACT_EVALUATION_SETTINGS
  );
}

export const artifactEvaluationQuizSchema = z.object({
  title: z.string(),
  questions: z.array(
    z.object({
      question: z.string(),
      diagrams: z.array(z.string()),
      correctAnswer: z.number(),
      hint: z.string().optional(),
    }),
  ),
  documentId: z.string().optional(),
  documentIds: z.array(z.string()).optional(),
  generationModel: z.string().optional(),
  agentModel: z.string().optional(),
});
export type IArtifactEvaluationQuiz = z.infer<
  typeof artifactEvaluationQuizSchema
>;

export function serializeArtifactEvaluationQuiz(
  quiz: Pick<IArtifactEvaluationQuiz, 'title' | 'questions'>,
): string {
  return JSON.stringify({
    title: quiz.title,
    questions: quiz.questions.map(
      ({ question, diagrams, correctAnswer, hint }) => ({
        question,
        diagrams,
        correctAnswer,
        hint: hint ?? null,
      }),
    ),
  });
}
