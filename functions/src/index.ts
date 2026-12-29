/**
 * Firebase Functions for StudyForge
 *
 * Generation, billing, API keys, and External API remain on the server.
 * Library reads and non-generation mutations are handled client-side via Firestore.
 */

import '@study-forge/backend-core/lib/firebase-global-options';
import { applyLangSmithProcessDefaults } from '@study-forge/backend-core/services/langsmith-tracing';

applyLangSmithProcessDefaults();
import { onRequest } from 'firebase-functions/v2/https';

/**
 * Health check endpoint (HTTP for monitoring).
 */
export const healthCheck = onRequest(
  {
    cors: true,
  },
  async (_req, res) => {
    res.json({
      status: 'healthy',
      timestamp: new Date().toISOString(),
    });
  },
);

// Generation — quizzes
export { generateQuiz } from './endpoints/quizzes';

export { processGenerationJob } from './tasks/process-generation-job';

export { sweepStaleGenerationsSchedule } from './tasks/sweep-stale-generations';
export { runAgentTurnTask } from './tasks/run-agent-turn-task';
export {
  generateDocumentNarrationTask,
  sweepStaleNarrationRunsSchedule,
} from './tasks/generate-document-narration-task';
export { sweepStaleAgentTurnsSchedule } from './tasks/sweep-stale-agent-turns';

export { generateDiagramQuiz } from './endpoints/diagram-quizzes';

export { generateSequenceQuiz } from './endpoints/sequence-quizzes';

export { generateMatchQuiz } from './endpoints/match-quizzes';

export { askDocumentQuestion } from './endpoints/document-question';
export { startDocumentVoice, documentVoiceReport } from './endpoints/document-voice';
export {
  deleteNotesForRemovedDocument,
  deleteNotesForRemovedDirectory,
  moveNotesWithDocument,
} from './triggers/voice-study-notes';
export { regenerateScratchPadQuestion } from './endpoints/scratch-pad-question';
export { clearScratchPadAvoidedQuestions } from './endpoints/scratch-pad-clear';
export { evaluateScratchPadAnswerCallable } from './endpoints/scratch-pad-evaluate';
export { saveScratchPadAnswer } from './endpoints/scratch-pad-save';
export { transcribeScratchPadAnswer } from './endpoints/scratch-pad-transcribe';

export { reviseDocumentWithAI } from './endpoints/document-revise';

// Document narration (ADR 013)
export {
  evaluateDocumentNarratability,
  quoteDocumentNarrationEndpoint as quoteDocumentNarration,
  startDocumentNarrationEndpoint as startDocumentNarration,
  removeDocumentNarrationEndpoint as removeDocumentNarration,
} from './endpoints/document-narration';
export { syncDocumentNarratability } from './triggers/document-narratability';

// Document ingest and generation (not CRUD)
export {
  createDocument,
  createDocumentFromPastedText,
  uploadAndCreateDocument,
  createDocumentFromUrl,
  generateFromPrompt,
  generateFromScreenshot,
} from './endpoints/documents';

export { generateRuleWithAI } from './endpoints/rule-ai';

export {
  evaluatePromptDiagramCount,
  evaluatePromptDiagramSuitability,
} from './endpoints/prompt-diagram-suitability';

export { generateFlashcards } from './endpoints/flashcards';

export { generateSlideDeck } from './endpoints/slide-decks';

export { api } from './endpoints/external-api';
export { mcp } from './endpoints/mcp';

export { agentMessageStream } from './endpoints/agent-message-stream';
export {
  startAgentTurnEndpoint as startAgentTurn,
  cancelAgentTurnEndpoint as cancelAgentTurn,
  listSuggestedAgentPromptsEndpoint as listSuggestedAgentPrompts,
} from './endpoints/agent-turns';

export {
  createApiKey,
  revokeApiKey,
  bulkRevokeApiKeys,
} from './endpoints/api-keys';

export {
  bootstrapUserProfileEndpoint as bootstrapUserProfile,
  skipOnboardingEndpoint as skipOnboarding,
} from './endpoints/auth';

export {
  getUsageSummary,
  getRecentUsageEvents,
} from './endpoints/usage-summary';

export {
  createBillingCheckoutSessionEndpoint as createBillingCheckoutSession,
  createBillingPortalSessionEndpoint as createBillingPortalSession,
  listSubscriptionPlansEndpoint as listSubscriptionPlans,
  updatePayAsYouGoSettingsEndpoint as updatePayAsYouGoSettings,
  refreshUsageSummary,
  stripeBillingWebhook,
} from './endpoints/billing';

export { processMonthlyOverageInvoicesSchedule } from './tasks/process-monthly-overage-invoices';

export { indexPlatformAgentKnowledgeDocument } from './triggers/platform-agent-knowledge-index';

export {
  syncDirectorySearchRecord,
  syncDocumentSearchRecord,
  syncQuizSearchRecord,
  syncFlashcardSetSearchRecord,
  syncSlideDeckSearchRecord,
  syncDiagramQuizSearchRecord,
  syncSequenceQuizSearchRecord,
  syncMatchQuizSearchRecord,
  syncChatSearchRecord,
} from './triggers/library-search-records';

export {
  retryAgentLibraryChanges,
  prepareAgentDelete,
  approveAgentLibraryChanges,
  runAgentLibraryChanges,
} from './endpoints/agent-library-changes';

// Post-generation artifact evaluation runs independently of generation jobs.
export {
  requestCompletedArtifactEvaluation,
  requestExternalDiagramQuizEvaluation,
  enqueueRequestedArtifactEvaluation,
} from './triggers/artifact-evaluations';
export { syncArtifactGoldenCase } from './triggers/artifact-golden-cases';
export {
  processArtifactEvaluation,
  reconcileArtifactEvaluationsSchedule,
} from './tasks/process-artifact-evaluation';
