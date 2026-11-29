import { useEffect, useRef } from 'react';
import type { IStatisticsPageApi } from '../../types/IStatisticsPageContext';

/** Data older than this is refetched when the browser tab is shown again. */
export const STATISTICS_FOCUS_REFRESH_AGE_MS = 60_000;

/**
 * Progress is cached for 5 minutes. Quizzes finished in the mobile app or
 * another tab do not invalidate this tab's cache, so coming back to the tab
 * refetches data older than a minute.
 */
export const useStatisticsPageEffects = (
  statisticsApi: IStatisticsPageApi,
): void => {
  // Latest callback, so the listener is added once.
  const refreshRef = useRef(statisticsApi.refreshIfOlderThan);
  useEffect(() => {
    refreshRef.current = statisticsApi.refreshIfOlderThan;
  }, [statisticsApi.refreshIfOlderThan]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refreshRef.current(STATISTICS_FOCUS_REFRESH_AGE_MS);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () =>
      document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, []);
};
