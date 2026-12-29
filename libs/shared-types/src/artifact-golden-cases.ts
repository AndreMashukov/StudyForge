import { z } from 'zod';
import { adaptDocumentContentForLlm } from './document-text';

export const ARTIFACT_GOLDEN_CASES_COLLECTION = 'artifactGoldenCases';
/** The private LangSmith dataset with a copy of every labeled question. */
export const ARTIFACT_GOLDEN_DATASET = 'Diagram Quiz: Golden Dataset';

export const DIAGRAM_QUIZ_OPTIONS = ['A', 'B', 'C', 'D'] as const;
const optionSchema = z.enum(DIAGRAM_QUIZ_OPTIONS);
export type DiagramQuizOption = z.infer<typeof optionSchema>;

/** The rubric checks that a label answers. */
export const ARTIFACT_GOLDEN_CHECKS = [
  'source_grounding',
  'unique_answer',
  'distractor_quality',
  'visual_clues',
  'instruction_adherence',
  'hint_quality',
  'pedagogical_quality',
] as const;
export type ArtifactGoldenCheck = (typeof ARTIFACT_GOLDEN_CHECKS)[number];

const goldenChecksSchema = z.partialRecord(
  z.enum(ARTIFACT_GOLDEN_CHECKS),
  z.enum(['pass', 'fail']),
);
export type IArtifactGoldenChecks = z.infer<typeof goldenChecksSchema>;

/** What a person thinks of one question, before it is turned into rubric checks. */
export const artifactGoldenLabelSchema = z.object({
  /** Every option that is right, going by the lesson. Null if they cannot tell. */
  rightOptions: z.array(optionSchema).nullable(),
  tooEasyOptions: z.array(optionSchema),
  giveawayOptions: z.array(optionSchema),
  badHint: z.boolean(),
  breaksInstructions: z.boolean(),
  unclearQuestion: z.boolean(),
  note: z.string().trim().max(2000),
});
export type IArtifactGoldenLabel = z.infer<typeof artifactGoldenLabelSchema>;

/** Everything the labeler saw. A copy, as learners can change or delete the originals. */
export const artifactGoldenContentSchema = z.object({
  question: z.object({
    question: z.string(),
    diagrams: z.array(z.string()).length(DIAGRAM_QUIZ_OPTIONS.length),
    correctAnswer: z.number().int().min(0).max(3),
    hint: z.string().optional(),
  }),
  lessons: z
    .array(
      z.object({
        title: z.string(),
        content: z.string(),
        contentFormat: z.enum(['html', 'markdown']),
      }),
    )
    .min(1),
  /** The rules and typed instructions as the automatic reviewers got them. Can be empty. */
  instructions: z.string(),
});
export type IArtifactGoldenContent = z.infer<
  typeof artifactGoldenContentSchema
>;

export const artifactGoldenCaseSchema = z.object({
  artifactKind: z.literal('diagramQuiz'),
  userId: z.string().min(1),
  recordId: z.string().min(1),
  /**
   * The ID of each lesson, and a hash of its text to recognize copies. Cases that share one are in
   * the same split.
   */
  lessonKeys: z.array(z.string()).min(1),
  evaluationId: z.string().min(1),
  quizTitle: z.string(),
  questionIndex: z.number().int().nonnegative(),
  generationModel: z.string().optional(),
  content: artifactGoldenContentSchema,
  /** "test" has no lesson used for tuning. */
  split: z.enum(['dev', 'test']),
  label: artifactGoldenLabelSchema,
  /** What the label means for each rubric check that applies. */
  checks: goldenChecksSchema,
  labeledBy: z.string(),
  labeledAt: z.string(),
  /** Changes with the label and the split. */
  version: z.string(),
  /** The version that LangSmith has caught up with. */
  syncedVersion: z.string().optional(),
  /** Set when the label is removed. The case stays until LangSmith has removed the question too. */
  removedAt: z.string().optional(),
});
export type IArtifactGoldenCase = z.infer<typeof artifactGoldenCaseSchema>;

/** The lessons of a quiz as one text, which is what the generator and the automatic reviewers get. */
export function joinLessonTexts(
  lessons: Pick<
    IArtifactGoldenContent['lessons'][number],
    'content' | 'contentFormat'
  >[],
): string {
  return lessons
    .map(({ content, contentFormat }) =>
      adaptDocumentContentForLlm(content, contentFormat),
    )
    .join('\n\n---\n\n');
}

/** Leaves out the checks that do not apply, such as the hint check without a hint. */
export function deriveGoldenChecks(
  label: IArtifactGoldenLabel,
  {
    question,
    instructions,
  }: Pick<IArtifactGoldenContent, 'question' | 'instructions'>,
): IArtifactGoldenChecks {
  const { rightOptions } = label;
  if (!rightOptions) return {};
  const failIf = (problem: boolean) => (problem ? 'fail' : 'pass');
  const key = DIAGRAM_QUIZ_OPTIONS[question.correctAnswer];
  return {
    source_grounding: failIf(!rightOptions.includes(key)),
    unique_answer: failIf(rightOptions.length !== 1),
    distractor_quality: failIf(label.tooEasyOptions.length > 0),
    visual_clues: failIf(label.giveawayOptions.length > 0),
    ...(instructions.trim()
      ? { instruction_adherence: failIf(label.breaksInstructions) }
      : {}),
    ...(question.hint ? { hint_quality: failIf(label.badHint) } : {}),
    pedagogical_quality: failIf(label.unclearQuestion),
  };
}
