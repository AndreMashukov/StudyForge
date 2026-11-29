import { useMemo } from 'react';
import { useParams } from 'react-router-dom';
import type { GetStatisticsQuizDetailRequest } from '@shared-types';
import { useAppDispatch, useAppSelector } from '../../../../../hooks/redux';
import {
  useGetStatisticsOverviewQuery,
  useGetStatisticsQuizDetailQuery,
  useGetStatisticsQuizPerformanceQuery,
} from '../../../../../store/api/Statistics';
import {
  loadMoreStatistics,
  setStatisticsQuizType,
  setStatisticsTimeRange,
} from '../../../../../store/slices/statisticsPageSlice';
import type { IStatisticsPageApi } from '../../../types/IStatisticsPageContext';
import {
  getStatisticsDateRange,
  isQuizTelemetryType,
} from '../../../utils/statisticsPageUtils';

export const useFetchStatisticsPageData = (): IStatisticsPageApi => {
  const params = useParams<'quizType' | 'quizId'>();
  const dispatch = useAppDispatch();
  const { timeRange, quizType, attemptLimit, activeTab } = useAppSelector(
    (state) => state.statisticsPage,
  );
  const request = useMemo(
    () => getStatisticsDateRange(timeRange, quizType),
    [timeRange, quizType],
  );
  const quizDetailRequest =
    useMemo<GetStatisticsQuizDetailRequest | null>(() => {
      if (!params.quizId || !isQuizTelemetryType(params.quizType)) return null;
      return { ...request, quizId: params.quizId, quizType: params.quizType };
    }, [params.quizId, params.quizType, request]);
  const isDetailRoute = Boolean(quizDetailRequest);
  const overviewQuery = useGetStatisticsOverviewQuery(
    { ...request, attemptLimit },
    { skip: isDetailRoute },
  );
  // Loaded only while its tab is open; the cache keeps it for 5 minutes.
  const performanceQuery = useGetStatisticsQuizPerformanceQuery(request, {
    skip: isDetailRoute || activeTab !== 'performance',
  });
  const quizDetailQuery = useGetStatisticsQuizDetailQuery(
    quizDetailRequest ?? { ...request, quizId: '', quizType: 'quiz' },
    { skip: !quizDetailRequest },
  );
  const overviewData = overviewQuery.currentData;
  // The queries the page is showing right now.
  const activeQueries = isDetailRoute
    ? [quizDetailQuery]
    : activeTab === 'performance'
      ? [overviewQuery, performanceQuery]
      : [overviewQuery];
  return {
    filters: { timeRange, quizType },
    isDetailRoute,
    quizDetailRequest,
    overview: {
      data: overviewData,
      isLoading: overviewQuery.isFetching && !overviewData,
      error: overviewQuery.error,
      refetch: overviewQuery.refetch,
      fulfilledAt: overviewQuery.fulfilledTimeStamp,
    },
    performance: {
      data: performanceQuery.currentData,
      isLoading: performanceQuery.isFetching && !performanceQuery.currentData,
      error: performanceQuery.error,
      refetch: performanceQuery.refetch,
      fulfilledAt: performanceQuery.fulfilledTimeStamp,
    },
    quizDetail: {
      data: quizDetailQuery.currentData,
      isLoading: quizDetailQuery.isFetching && !quizDetailQuery.currentData,
      error: quizDetailQuery.error,
      refetch: quizDetailQuery.refetch,
      fulfilledAt: quizDetailQuery.fulfilledTimeStamp,
    },
    isRefreshing: activeQueries.some(
      (query) => query.isFetching && Boolean(query.currentData),
    ),
    refresh: () => {
      for (const query of activeQueries) {
        void query.refetch();
      }
    },
    refreshIfOlderThan: (maxAgeMs) => {
      const now = Date.now();
      for (const query of activeQueries) {
        if (
          !query.isFetching &&
          query.fulfilledTimeStamp &&
          now - query.fulfilledTimeStamp > maxAgeMs
        ) {
          void query.refetch();
        }
      }
    },
    isLoadingMoreAttempts: Boolean(overviewData && overviewQuery.isFetching),
    loadMoreError:
      overviewData && overviewQuery.error
        ? 'Could not refresh questions. Please try again.'
        : null,
    loadMoreAttempts: async () => {
      if (overviewQuery.error) {
        await overviewQuery.refetch();
        return;
      }
      if (overviewData?.hasMoreAttempts && !overviewQuery.isFetching)
        dispatch(loadMoreStatistics());
    },
    setTimeRange: (range) => {
      dispatch(setStatisticsTimeRange(range));
    },
    setQuizType: (type) => {
      dispatch(setStatisticsQuizType(type));
    },
  };
};
