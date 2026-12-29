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

export { api } from './api/external-api';
export { mcp } from './api/mcp';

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
