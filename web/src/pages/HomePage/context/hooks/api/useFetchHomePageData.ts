import { useMemo } from 'react';
import { useAppSelector } from '../../../../../hooks/redux';
import { useAuth } from '../../../../../contexts/AuthContext';
import { useGetInteractionStatsQuery } from '../../../../../store/api/InteractionTracking/interactionTrackingApi';
import { useGetDirectoryTreeQuery } from '../../../../../store/api/Directory/DirectoryApi';
import { useGetCompletedDashboardArtifactsQuery } from '../../../../../store/api/Dashboard/DashboardApi';
import {
  dashboardDateRange,
  dashboardFilteredRange,
  HEATMAP_DAY_COUNT,
  previousDashboardRange,
} from '../../../utils/dashboardUtils';

export const useFetchHomePageData = () => {
  const { user } = useAuth();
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
    directories,
    generations,
  };
};
