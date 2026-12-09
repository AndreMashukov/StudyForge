import { useMemo, useSyncExternalStore } from 'react';
import { useAppSelector } from '../../../../../hooks/redux';
import { useAuth } from '../../../../../contexts/AuthContext';
import { useGetInteractionStatsQuery } from '../../../../../store/api/InteractionTracking/interactionTrackingApi';
import { useGetStudyDaysQuery } from '../../../../../store/api/StudyTime/studyTimeApi';
import { useGetDirectoryTreeQuery } from '../../../../../store/api/Directory/DirectoryApi';
import { useGetCompletedDashboardArtifactsQuery } from '../../../../../store/api/Dashboard/DashboardApi';
import { studyTimeTracker } from '../../../../../services/studyTimeTracker';
import {
  dashboardDateRange,
  dashboardFilteredRange,
  HEATMAP_DAY_COUNT,
  previousDashboardRange,
} from '../../../utils/dashboardUtils';

export const useFetchHomePageData = () => {
  const { user } = useAuth();
  const studyTimePending = useSyncExternalStore(
    studyTimeTracker.subscribe,
    studyTimeTracker.hasPending,
  );
  const { timeframe, reportingDate } = useAppSelector(
    (state) => state.homePage,
  );
  const range = useMemo(
    () => dashboardFilteredRange(reportingDate, timeframe),
    [reportingDate, timeframe],
  );
  const previousRange = useMemo(() => previousDashboardRange(range), [range]);
  const historyRange = useMemo(
    () => dashboardDateRange(reportingDate, HEATMAP_DAY_COUNT),
    [reportingDate],
  );
  const options = {
    skip: !user,
    refetchOnMountOrArgChange: true,
    pollingInterval: 60_000,
    skipPollingIfUnfocused: true,
  };
  const activity = useGetInteractionStatsQuery(
    { startDate: range.startDate, endDate: range.endDate },
    options,
  );
  const history = useGetInteractionStatsQuery(
    { startDate: historyRange.startDate, endDate: historyRange.endDate },
    options,
  );
  // Session data for the whole heatmap window; the previous period of a
  // 30-day range sits inside it, so one query serves every card.
  const studyDays = useGetStudyDaysQuery(
    { startDate: historyRange.startDate, endDate: historyRange.endDate },
    options,
  );
  const directories = useGetDirectoryTreeQuery(undefined, { skip: !user });
  // One query covers the previous period and the current range, so the
  // comparison needs no extra request.
  const generations = useGetCompletedDashboardArtifactsQuery(
    { startDate: previousRange.startDate, endDate: range.endDate },
    options,
  );
  return {
    range,
    previousRange,
    historyRange,
    activity,
    history,
    studyDays,
    studyTimePending,
    directories,
    generations,
  };
};
