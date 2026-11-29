import type { ThunkAction, UnknownAction } from '@reduxjs/toolkit';
import type { RootState } from '../../../store';
import { statisticsApi } from '../../../store/api/Statistics/statisticsApi';
import { getStatisticsDateRange } from './statisticsPageUtils';

/**
 * Starts loading the Progress overview the page will ask for, with the same
 * arguments (so the same cache entry). Does nothing when it is already cached.
 */
export const prefetchStatisticsOverview =
  (): ThunkAction<void, RootState, unknown, UnknownAction> =>
  (dispatch, getState) => {
    const { timeRange, quizType, attemptLimit } = getState().statisticsPage;
    dispatch(
      statisticsApi.util.prefetch(
        'getStatisticsOverview',
        { ...getStatisticsDateRange(timeRange, quizType), attemptLimit },
        { force: false },
      ),
    );
  };
