/**
 * Named generation steps. A step's token budget, temperature and reasoning
 * switch live here, in code (ADR 022): change them in a commit and deploy them
 * with the prompt they tune. Resolve order: step seed → global defaults.
 * Call sites pass a flow id (or a code-only profile when no step preset exists).
 */

export type LlmGenerationFlowId =
  | 'sequenceQuiz'
  | 'matchQuiz'
  | 'diagramQuiz.plan'
  | 'diagramQuiz.batch'
  | 'diagramQuiz.agent'
  | 'documentFromScreenshot'
  | 'slideDeck.imageBrief'
  | 'flashcards.plan'
  | 'flashcards.batch'
  | 'flashcards.languageClassify'
  | 'sourceDocumentEnhancement'
  | 'ruleGeneration'
  | 'screenshot.compliance'
  | 'screenshot.refine';

export const LLM_GENERATION_FLOW_IDS: LlmGenerationFlowId[] = [
  'sequenceQuiz',
  'matchQuiz',
  'diagramQuiz.plan',
  'diagramQuiz.batch',
  'diagramQuiz.agent',
  'documentFromScreenshot',
  'slideDeck.imageBrief',
  'flashcards.plan',
  'flashcards.batch',
  'flashcards.languageClassify',
  'sourceDocumentEnhancement',
  'ruleGeneration',
  'screenshot.compliance',
  'screenshot.refine',
];

export interface ILlmGenerationFlowOverrides {
  maxOutputTokens?: number;
  temperature?: number;
  topK?: number;
  topP?: number;
  disableReasoning?: boolean;
  thinkingBudget?: number;
}

/**
 * Code seeds for each generation step. Former named-profile sampling values are
 * baked in, so resolve is step → global.
 */
export const DEFAULT_LLM_GENERATION_FLOWS: Record<
  LlmGenerationFlowId,
  Required<
    Pick<
      ILlmGenerationFlowOverrides,
      'maxOutputTokens' | 'temperature' | 'disableReasoning'
    >
  > &
    ILlmGenerationFlowOverrides
> = {
  // Full sequence-quiz JSON (8–12 questions). Raised for thinking models.
  sequenceQuiz: {
    maxOutputTokens: 32_768,
    temperature: 0.4,
    disableReasoning: true,
  },
  // Full match-quiz JSON (5 questions with prompts and option banks).
  matchQuiz: {
    maxOutputTokens: 32_768,
    temperature: 0.4,
    disableReasoning: true,
  },
  // Compact question-plan phase before Mermaid batches.
  'diagramQuiz.plan': {
    maxOutputTokens: 32_768,
    temperature: 0.4,
    disableReasoning: true,
  },
  // Mermaid diagram batches for diagram quiz options.
  'diagramQuiz.batch': {
    maxOutputTokens: 32_768,
    temperature: 0.4,
    disableReasoning: true,
  },
  // Repair, rebalance, critic and refine helpers.
  'diagramQuiz.agent': {
    maxOutputTokens: 32_768,
    temperature: 0.2,
    disableReasoning: false,
  },
  // Vision HTML generation from screenshots.
  documentFromScreenshot: {
    maxOutputTokens: 32_768,
    temperature: 0.7,
    disableReasoning: true,
  },
  // Short text brief before slide image generation.
  'slideDeck.imageBrief': {
    maxOutputTokens: 4096,
    temperature: 0.7,
    disableReasoning: true,
  },
  // Term-plan phase for chunked flashcard generation.
  'flashcards.plan': {
    maxOutputTokens: 8192,
    temperature: 0.4,
    disableReasoning: true,
  },
  // Batch expand phase for chunked flashcard generation.
  'flashcards.batch': {
    maxOutputTokens: 12_288,
    temperature: 0.4,
    disableReasoning: true,
  },
  // Tiny JSON classification before language-learning cards.
  'flashcards.languageClassify': {
    maxOutputTokens: 1024,
    temperature: 0.1,
    disableReasoning: true,
  },
  // Faithful conversion of uploaded, pasted or scraped source material to HTML.
  sourceDocumentEnhancement: {
    maxOutputTokens: 32_768,
    temperature: 0.2,
    disableReasoning: false,
  },
  // Folder prompt drafting from a topic or description.
  ruleGeneration: {
    maxOutputTokens: 8192,
    temperature: 0.5,
    disableReasoning: false,
  },
  // Lightweight rule-compliance JSON review. Reasoning off so the budget goes
  // to the verdict.
  'screenshot.compliance': {
    maxOutputTokens: 8192,
    temperature: 0.2,
    disableReasoning: true,
  },
  // Full HTML rewrite to satisfy folder prompts.
  'screenshot.refine': {
    maxOutputTokens: 16_384,
    temperature: 0.3,
    disableReasoning: true,
  },
};

export function isLlmGenerationFlowId(
  value: string,
): value is LlmGenerationFlowId {
  return (LLM_GENERATION_FLOW_IDS as string[]).includes(value);
}

export interface ILlmGenerationFlowBaseSettings {
  requestTimeoutMs: number;
  maxOutputTokens: number;
  temperature: number;
  topK: number;
  topP: number;
  disableReasoning: boolean;
  thinkingBudget?: number;
}

/** Merge a step's code seed onto the global defaults (step → global). */
export function applyLlmGenerationFlowOverrides(
  base: ILlmGenerationFlowBaseSettings,
  flowId: LlmGenerationFlowId,
): ILlmGenerationFlowBaseSettings {
  const seedFlow = DEFAULT_LLM_GENERATION_FLOWS[flowId];

  const merged: ILlmGenerationFlowBaseSettings = {
    requestTimeoutMs: base.requestTimeoutMs,
    maxOutputTokens: seedFlow.maxOutputTokens ?? base.maxOutputTokens,
    temperature: seedFlow.temperature ?? base.temperature,
    topK: seedFlow.topK ?? base.topK,
    topP: seedFlow.topP ?? base.topP,
    disableReasoning: seedFlow.disableReasoning ?? base.disableReasoning,
  };

  const thinkingBudget = seedFlow.thinkingBudget ?? base.thinkingBudget;
  if (thinkingBudget !== undefined) {
    merged.thinkingBudget = thinkingBudget;
  }

  return merged;
}
