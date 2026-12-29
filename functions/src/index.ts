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

// Document narration (ADR 013)
export {
  evaluateDocumentNarratability,
  quoteDocumentNarrationEndpoint as quoteDocumentNarration,
  startDocumentNarrationEndpoint as startDocumentNarration,
  removeDocumentNarrationEndpoint as removeDocumentNarration,
} from './documents/document-narration';
export { syncDocumentNarratability } from './documents/document-narratability';

// Document ingest and generation (not CRUD)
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

export { api } from './api/external-api';
export { mcp } from './api/mcp';

export { agentMessageStream } from './agent/agent-message-stream';
export {
  startAgentTurnEndpoint as startAgentTurn,
  cancelAgentTurnEndpoint as cancelAgentTurn,
  listSuggestedAgentPromptsEndpoint as listSuggestedAgentPrompts,
} from './agent/agent-turns';

export {
  createApiKey,
  revokeApiKey,
  bulkRevokeApiKeys,
} from './api/api-keys';

export { bootstrapUserProfileEndpoint as bootstrapUserProfile } from './account/bootstrap-user-profile';
export { skipOnboardingEndpoint as skipOnboarding } from './account/skip-onboarding';

export {
  getUsageSummary,
  getRecentUsageEvents,
} from './billing/usage-summary';
export { refreshUsageSummary } from './billing/usage-summary';

export {
  createBillingCheckoutSessionEndpoint as createBillingCheckoutSession,
  createBillingPortalSessionEndpoint as createBillingPortalSession,
  listSubscriptionPlansEndpoint as listSubscriptionPlans,
  updatePayAsYouGoSettingsEndpoint as updatePayAsYouGoSettings,
  stripeBillingWebhook,
} from './billing/billing';

export { processMonthlyOverageInvoicesSchedule } from './billing/process-monthly-overage-invoices';

export { indexPlatformAgentKnowledgeDocument } from './agent/platform-agent-knowledge-index';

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
} from './library/library-search-records';

export {
  retryAgentLibraryChanges,
  prepareAgentDelete,
  approveAgentLibraryChanges,
  runAgentLibraryChanges,
} from './agent/agent-library-changes';

// Post-generation artifact evaluation runs independently of generation jobs.
export {
  requestCompletedArtifactEvaluation,
  requestExternalDiagramQuizEvaluation,
  enqueueRequestedArtifactEvaluation,
} from './evaluations/artifact-evaluations';
export { syncArtifactGoldenCase } from './evaluations/artifact-golden-cases';
export {
  processArtifactEvaluation,
  reconcileArtifactEvaluationsSchedule,
} from './evaluations/process-artifact-evaluation';
