export {
  buildDecisionsUrl,
  diagramCountFromScore,
  DIAGRAM_SUITABILITY_THRESHOLD,
  evaluateMermaidDiagramCount,
  evaluateMermaidDiagramSuitability,
} from './prompt-diagram-decisions-client';
export type {
  IEvaluateMermaidDiagramCountResult,
  IEvaluateMermaidDiagramSuitabilityParams,
  IEvaluateMermaidDiagramSuitabilityResult,
} from './prompt-diagram-decisions-client';
export { LlmGenerationService } from './llm-generation-service';
export type { GenerateFlashcardsResult } from './llm-generation-service';
export {
  validateContentForArtifactGeneration,
  validateContentForQuiz,
  type IArtifactSourceContent,
} from './content-validation';
export {
  type QuizGenerationResponse,
  type DiagramQuizGenerationResponse,
  type SequenceQuizGenerationResponse,
  type IQuizGenerationQuestion,
  type IQuizGenerationResponse,
  type IDiagramQuizGenerationQuestion,
  type IDiagramQuizGenerationResponse,
  type ISequenceQuizGenerationQuestion,
  type ISequenceQuizGenerationResponse,
  type GeminiQuizResponse,
  type GeminiDiagramQuizResponse,
  type GeminiSequenceQuizResponse,
} from './generation-response-types';
export { JsonSanitizer } from './json-sanitizer';
export { generateDiagramQuizDirect } from './diagram-quiz-direct-generation';
export {
  shuffleQuizResponseOptions,
  shuffleDiagramQuizResponseOptions,
  type RandomSource,
} from './answer-option-shuffle';
export {
  resolveTextGenerationModelLabel,
  resolveScreenshotGenerationModelLabel,
  resolveSlideDeckGenerationModelLabel,
  resolveSlideDeckGenerationAudit,
} from './resolve-generation-model';
export { LlmGenerationRouteResolver } from './llm-generation-route-resolver';
export {
  formatGenerationModelLabel,
  resolveTextGenerationAudit,
  toGenerationModelUsage,
} from './generation-model-usage';
export { LlmRouteResolver } from './llm-route-resolver';
export { LlmImageRouteResolver } from './llm-image-route-resolver';
export { LlmVisionRouteResolver } from './llm-vision-route-resolver';
export { LlmSetupRepository } from './llm-setup-repository';
export {
  applyLlmGenerationDefaults,
  type IApplyLlmGenerationDefaultsOptions,
} from './llm-generation-defaults';
export { resolveLlmGenerationProfile } from '@shared-types/llm-generation-profile-map';
export {
  buildRoutedTextConfig,
  generateExternalProviderText,
  resolveTextRoute,
  type IExternalProviderTextOptions,
  type TextRouteContext,
} from './llm-text-runner';
export { LlmRoutingError, isLlmRoutingError } from './llm-routing-error';
export {
  decryptLlmSecret,
  isLlmEncryptionAvailable,
} from './llm-secret-resolver';
export {
  callToolChatCompletions,
  resolveToolChatCompletionsUrl,
  normalizeMessagesForWire,
  buildToolChatRequestBody,
  buildToolChatProviderBodyExtras,
  shouldStreamToolChat,
  toolCallNeedsGeminiSignatureRetry,
  extractAssistantMessage,
  parseWireToolCall,
  toWireToolCall,
  type ILlmOpenAiToolDefinition,
  type ILlmToolChatMessage,
  type ILlmToolChatToolCall,
  type ILlmToolChatProviderMetadata,
} from './llm-tool-chat';
export type {
  LlmCapability,
  LlmTextConfig,
  LlmTextRequest,
  LlmTextResult,
  ResolvedRoute,
  IGenerateTextOptions,
} from './types';
export type { LlmProviderClient } from './llm-provider-client';
