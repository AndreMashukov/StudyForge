import {
  GetStatisticsOverviewResponse,
  GetStatisticsQuizDetailRequest,
  GetStatisticsQuizDetailResponse,
  GetStatisticsQuizPerformanceResponse,
  StatisticsQuizTypeFilter,
  StatisticsTimeRangeKey,
} from '@shared-types';
import { IStatisticsPageHandlers } from './IStatisticsPageHandlers';

export interface IStatisticsQueryState<T> {
  data: T | undefined;
  isLoading: boolean;
  error: unknown;
  refetch: () => void;
  /** When the cached data was fetched (ms since epoch). */
  fulfilledAt?: number;
}

export interface IStatisticsPageApi {
  filters: {
    timeRange: StatisticsTimeRangeKey;
    quizType: StatisticsQuizTypeFilter;
  };
  isDetailRoute: boolean;
  quizDetailRequest: GetStatisticsQuizDetailRequest | null;
  overview: IStatisticsQueryState<GetStatisticsOverviewResponse>;
  performance: IStatisticsQueryState<GetStatisticsQuizPerformanceResponse>;
  quizDetail: IStatisticsQueryState<GetStatisticsQuizDetailResponse>;
  /** A query the page shows is fetching again while showing cached data. */
  isRefreshing: boolean;
  /** Refetches the queries the page shows. */
  refresh: () => void;
  /** Refetches the shown queries whose data is older than `maxAgeMs`. */
  refreshIfOlderThan: (maxAgeMs: number) => void;
  isLoadingMoreAttempts: boolean;
  loadMoreError: string | null;
  loadMoreAttempts: () => Promise<void>;
  setTimeRange: (range: StatisticsTimeRangeKey) => void;
  setQuizType: (type: StatisticsQuizTypeFilter) => void;
}

export interface IStatisticsPageContext {
  statisticsApi: IStatisticsPageApi;
  handlers: IStatisticsPageHandlers;
}
