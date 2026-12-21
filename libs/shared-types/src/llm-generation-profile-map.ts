import type { GenerationKind } from './generation-kind-metadata';
import type { LlmGenerationProfileId } from './llm-generation-settings';

/** Generation kinds plus internal steps that inherit a kind's route. */
type ProfiledCapability = GenerationKind | 'diagramQuizAgent';

const CAPABILITY_PROFILE_MAP: Partial<
  Record<ProfiledCapability, LlmGenerationProfileId>
> = {
  quiz: 'structuredArtifact',
  sequenceQuiz: 'structuredArtifact',
  matchQuiz: 'structuredArtifact',
  diagramQuiz: 'structuredArtifact',
  flashcards: 'structuredArtifact',
  documentFromPrompt: 'longformContent',
  documentFromScreenshot: 'longformContent',
  slideDeckText: 'longformContent',
  documentQuestion: 'explanatoryChat',
  scratchPadQuestion: 'explanatoryChat',
  directoryScopedAgent: 'explanatoryChat',
  directoryAgent: 'explanatoryChat',
  agentExecutor: 'explanatoryChat',
  documentRevise: 'faithfulEdit',
  ruleGeneration: 'faithfulEdit',
  sourceDocumentEnhancement: 'deterministicUtility',
  diagramQuizAgent: 'deterministicUtility',
  escalation: 'deterministicUtility',
};

export function resolveLlmGenerationProfile(
  capability: ProfiledCapability,
): LlmGenerationProfileId | undefined {
  return CAPABILITY_PROFILE_MAP[capability];
}
