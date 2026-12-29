import { onCall } from 'firebase-functions/v2/https';
import { throwCallableError } from '@study-forge/backend-core/lib/callable-error';
import { validateVerifiedAuth } from '@study-forge/backend-core/lib/auth';
import { skipOnboarding } from '@study-forge/backend-core/services/user-onboarding-service';
import type { ApiResponse, ISkipOnboardingResponse } from '@shared-types';

export const skipOnboardingEndpoint = onCall(
  { region: 'asia-east1', cors: true },
  async (request): Promise<ApiResponse<ISkipOnboardingResponse>> => {
    try {
      const userId = await validateVerifiedAuth(request);
      const onboarding = await skipOnboarding(userId);
      if (!onboarding) {
        throw new Error('This account has no onboarding to skip.');
      }
      return { success: true, data: { onboarding } };
    } catch (error) {
      throwCallableError(error, 'Failed to skip onboarding');
    }
  },
);
