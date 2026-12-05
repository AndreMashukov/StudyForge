import { DEFAULT_USAGE_CREDIT_COSTS } from '@shared-types';

export const AGENT_GENERATION_LIMITS = {
  maxCredits: 100,
  maxDocuments: 10,
  maxQuizzes: 10,
  maxFlashcardSets: 10,
  maxSourceDocuments: 5,
} as const;

export interface IAgentGenerationPlanCounts {
  documents: number;
  quizzes: number;
  flashcardSets: number;
  diagramQuizzes: number;
  sequenceQuizzes: number;
  matchQuizzes: number;
  slideDecks: number;
}

const generationItems = [
  {
    count: 'documents',
    kind: 'documentFromPrompt',
    singular: 'document',
    plural: 'documents',
  },
  { count: 'quizzes', kind: 'quiz', singular: 'quiz', plural: 'quizzes' },
  {
    count: 'flashcardSets',
    kind: 'flashcards',
    singular: 'flashcard set',
    plural: 'flashcard sets',
  },
  {
    count: 'diagramQuizzes',
    kind: 'diagramQuiz',
    singular: 'diagram quiz',
    plural: 'diagram quizzes',
  },
  {
    count: 'sequenceQuizzes',
    kind: 'sequenceQuiz',
    singular: 'sequence quiz',
    plural: 'sequence quizzes',
  },
  {
    count: 'matchQuizzes',
    kind: 'matchQuiz',
    singular: 'match quiz',
    plural: 'match quizzes',
  },
  {
    count: 'slideDecks',
    kind: 'slideDeckText',
    singular: 'slide deck',
    plural: 'slide decks',
  },
] as const;

export function emptyGenerationPlanCounts(): IAgentGenerationPlanCounts {
  return {
    documents: 0,
    quizzes: 0,
    flashcardSets: 0,
    diagramQuizzes: 0,
    sequenceQuizzes: 0,
    matchQuizzes: 0,
    slideDecks: 0,
  };
}

export interface IAgentGenerationPlanEvaluation {
  counts: IAgentGenerationPlanCounts;
  estimatedCredits: number;
  requiresConfirmation: boolean;
  exceedsHardLimits: boolean;
}

export function estimateGenerationCredits(
  counts: IAgentGenerationPlanCounts,
): number {
  return generationItems.reduce(
    (total, item) =>
      total + counts[item.count] * DEFAULT_USAGE_CREDIT_COSTS[item.kind],
    0,
  );
}

export function evaluateGenerationPlan(
  counts: IAgentGenerationPlanCounts,
): IAgentGenerationPlanEvaluation {
  const estimatedCredits = estimateGenerationCredits(counts);
  const totalQuizzes =
    counts.quizzes +
    counts.diagramQuizzes +
    counts.sequenceQuizzes +
    counts.matchQuizzes;
  const exceedsHardLimits =
    counts.documents > AGENT_GENERATION_LIMITS.maxDocuments ||
    totalQuizzes > AGENT_GENERATION_LIMITS.maxQuizzes ||
    counts.flashcardSets > AGENT_GENERATION_LIMITS.maxFlashcardSets ||
    estimatedCredits > AGENT_GENERATION_LIMITS.maxCredits;

  return {
    counts,
    estimatedCredits,
    requiresConfirmation: exceedsHardLimits,
    exceedsHardLimits,
  };
}

export function assertGenerationBatchAllowed(
  currentCounts: IAgentGenerationPlanCounts,
  next: Partial<IAgentGenerationPlanCounts>,
): void {
  const merged = { ...currentCounts };
  for (const { count } of generationItems) {
    merged[count] += next[count] ?? 0;
  }
  if (evaluateGenerationPlan(merged).exceedsHardLimits) {
    throw new Error(
      `Generation limit exceeded for this turn: max ${AGENT_GENERATION_LIMITS.maxDocuments} documents, ${AGENT_GENERATION_LIMITS.maxQuizzes} quizzes across all formats, ${AGENT_GENERATION_LIMITS.maxFlashcardSets} flashcard sets, and ${AGENT_GENERATION_LIMITS.maxCredits} estimated credits. Propose a smaller plan and ask for confirmation before continuing.`,
    );
  }
}

export function formatGenerationEstimate(
  counts: IAgentGenerationPlanCounts,
): string {
  const parts = generationItems.flatMap(({ count, kind, singular, plural }) => {
    const quantity = counts[count];
    return quantity > 0
      ? [
          `${quantity} ${quantity === 1 ? singular : plural} (${DEFAULT_USAGE_CREDIT_COSTS[kind]} credits each)`,
        ]
      : [];
  });
  return `${parts.join(', ')}. Estimated total: ${estimateGenerationCredits(counts)} credits.`;
}
