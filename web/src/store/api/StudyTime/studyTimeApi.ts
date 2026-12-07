import type { IStudyDay } from '@studyforge/client-data/studyTimeMutations';
import { getStudyDaysFromFirestore } from '@studyforge/client-data/studyDayQueries';
import { baseApi } from '../baseApi';
import { auth } from '../../../config/firebase';
import {
  authRequiredError,
  customError,
} from '../../../services/firestoreReadUtils';

export interface IGetStudyDaysRequest {
  startDate: string;
  endDate: string;
}

export interface IGetStudyDaysResponse {
  days: IStudyDay[];
}

export const studyTimeApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getStudyDays: builder.query<IGetStudyDaysResponse, IGetStudyDaysRequest>({
      async queryFn(range) {
        const userId = auth.currentUser?.uid;
        if (!userId) return authRequiredError();
        try {
          return {
            data: { days: await getStudyDaysFromFirestore(userId, range) },
          };
        } catch (error) {
          return customError(
            error instanceof Error
              ? error.message
              : 'Could not load study time',
          );
        }
      },
      providesTags: ['InteractionStats'],
    }),
  }),
  overrideExisting: false,
});

export const { useGetStudyDaysQuery } = studyTimeApi;
