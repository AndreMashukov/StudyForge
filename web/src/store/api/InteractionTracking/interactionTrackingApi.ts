import { baseApi } from '../baseApi';
import { auth } from '../../../config/firebase';
import { getInteractionStatsFromFirestore } from '../../../services/interactionTrackingMutations';
import {
  authRequiredError,
  customError,
} from '../../../services/firestoreReadUtils';
import {
  GetInteractionStatsRequest,
  GetInteractionStatsResponse,
} from '@shared-types';

function mutationError(error: unknown) {
  return customError(error instanceof Error ? error.message : 'Unknown error');
}

export const interactionTrackingApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getInteractionStats: builder.query<
      GetInteractionStatsResponse,
      GetInteractionStatsRequest
    >({
      async queryFn(data) {
        const userId = auth.currentUser?.uid;
        if (!userId) return authRequiredError();
        try {
          const stats = await getInteractionStatsFromFirestore(userId, data);
          return { data: { stats } };
        } catch (error) {
          return mutationError(error);
        }
      },
      providesTags: ['InteractionStats'],
    }),
  }),
  overrideExisting: false,
});

export const { useGetInteractionStatsQuery } = interactionTrackingApi;
