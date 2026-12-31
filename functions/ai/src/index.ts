/** Firebase AI functions for StudyForge. */
import '@study-forge/backend-core/lib/firebase-global-options';
import { applyLangSmithProcessDefaults } from '@study-forge/backend-core/services/langsmith-tracing';

applyLangSmithProcessDefaults();

export { generateQuiz } from './generation/quizzes';

export { processGenerationJob } from './generation/process-generation-job';

export { sweepStaleGenerationsSchedule } from './generation/sweep-stale-generations';

export { runAgentTurnTask } from './agent/run-agent-turn-task';

export {
  generateDocumentNarrationTask,
  sweepStaleNarrationRunsSchedule,
} from './documents/generate-document-narration-task';

export { sweepStaleAgentTurnsSchedule } from './agent/sweep-stale-agent-turns';

export { generateDiagramQuiz } from './generation/diagram-quizzes';

export { generateSequenceQuiz } from './generation/sequence-quizzes';

export { generateMatchQuiz } from './generation/match-quizzes';

export { askDocumentQuestion } from './documents/document-question';

export { startDocumentVoice, documentVoiceReport } from './documents/document-voice';

export {
  deleteNotesForRemovedDocument,
  deleteNotesForRemovedDirectory,
  moveNotesWithDocument,
} from './documents/voice-study-notes';

export { regenerateScratchPadQuestion } from './documents/scratch-pad-question';

export { clearScratchPadAvoidedQuestions } from './documents/scratch-pad-clear';

export { evaluateScratchPadAnswerCallable } from './documents/scratch-pad-evaluate';

export { saveScratchPadAnswer } from './documents/scratch-pad-save';

export { transcribeScratchPadAnswer } from './documents/scratch-pad-transcribe';

export { reviseDocumentWithAI } from './documents/document-revise';

export {
  evaluateDocumentNarratability,
  quoteDocumentNarrationEndpoint as quoteDocumentNarration,
  startDocumentNarrationEndpoint as startDocumentNarration,
  removeDocumentNarrationEndpoint as removeDocumentNarration,
} from './documents/document-narration';

export { syncDocumentNarratability } from './documents/document-narratability';

export {
  createDocument,
  createDocumentFromPastedText,
  uploadAndCreateDocument,
  createDocumentFromUrl,
  generateFromPrompt,
  generateFromScreenshot,
} from './documents/documents';

export { generateRuleWithAI } from './library/rule-ai';

export {
  evaluatePromptDiagramCount,
  evaluatePromptDiagramSuitability,
} from './generation/prompt-diagram-suitability';

export { generateFlashcards } from './generation/flashcards';

export { generateSlideDeck } from './generation/slide-decks';

export { agentMessageStream } from './agent/agent-message-stream';

export {
  startAgentTurnEndpoint as startAgentTurn,
  cancelAgentTurnEndpoint as cancelAgentTurn,
  listSuggestedAgentPromptsEndpoint as listSuggestedAgentPrompts,
} from './agent/agent-turns';

export { indexPlatformAgentKnowledgeDocument } from './agent/platform-agent-knowledge-index';

export {
  retryAgentLibraryChanges,
  prepareAgentDelete,
  approveAgentLibraryChanges,
  runAgentLibraryChanges,
} from './agent/agent-library-changes';

export {
  requestCompletedArtifactEvaluation,
  requestExternalDiagramQuizEvaluation,
  enqueueRequestedArtifactEvaluation,
} from './evaluations/artifact-evaluations';

export { syncArtifactGoldenCase } from './evaluations/artifact-golden-cases';

export {
  enqueueRequestedArtifactExperiment,
  processArtifactExperiment,
} from './evaluations/artifact-experiments';

export {
  processArtifactEvaluation,
  reconcileArtifactEvaluationsSchedule,
} from './evaluations/process-artifact-evaluation';
