import { onCall } from 'firebase-functions/v2/https';
import { validateVerifiedAuth } from '@study-forge/backend-core/lib/auth';
import { throwCallableError } from '@study-forge/backend-core/lib/callable-error';
import {
  getUserUsageSummary,
  listRecentUsageEvents,
} from '@study-forge/backend-billing/usage-limits-service';
import { getUserBillingState } from '@study-forge/backend-billing/billing-state';
import type { IUserBillingState } from '@shared-types/billing';
import type { ApiResponse } from '@shared-types';
import type { IUserUsageSummary } from '@shared-types/usage-limits';

export const getUsageSummary = onCall(
  { region: 'asia-east1', cors: true },
  async (request): Promise<ApiResponse<IUserUsageSummary>> => {
    try {
      const userId = await validateVerifiedAuth(request);
      const summary = await getUserUsageSummary(userId);

      return {
        success: true,
        data: summary,
      };
    } catch (error) {
      throwCallableError(error, 'Failed to load usage summary');
    }
  }
);

export const getRecentUsageEvents = onCall(
  { region: 'asia-east1', cors: true },
  async (request): Promise<ApiResponse<Array<Record<string, unknown>>>> => {
    try {
      const userId = await validateVerifiedAuth(request);
      const limit = typeof request.data?.limit === 'number' ? request.data.limit : 20;
      const events = await listRecentUsageEvents(userId, Math.min(limit, 50));

      return {
        success: true,
        data: events,
      };
    } catch (error) {
      throwCallableError(error, 'Failed to load usage events');
    }
  }
);

export const getBillingState = onCall(
  { region: 'asia-east1', cors: true },
  async (request): Promise<ApiResponse<IUserBillingState>> => {
    try {
      const userId = await validateVerifiedAuth(request);
      const billing = await getUserBillingState(userId);

      return {
        success: true,
        data: billing,
      };
    } catch (error) {
      throwCallableError(error, 'Failed to load billing state');
    }
  },
);

export const refreshUsageSummary = onCall(
  { region: 'asia-east1', cors: true },
  async (request): Promise<ApiResponse<IUserUsageSummary>> => {
    try {
      const userId = await validateVerifiedAuth(request);
      const summary = await getUserUsageSummary(userId);

      return {
        success: true,
        data: summary,
      };
    } catch (error) {
      throwCallableError(error, 'Failed to refresh usage summary');
    }
  },
);
