import React, { ReactNode } from 'react';
import { StatisticsPageContext } from './StatisticsPageContext';
import { useFetchStatisticsPageData } from './hooks/api/useFetchStatisticsPageData';
import { useStatisticsPageHandlers } from './hooks/useStatisticsPageHandlers';
import { useStatisticsPageEffects } from './hooks/useStatisticsPageEffects';
import { IStatisticsPageContext } from '../types/IStatisticsPageContext';
import { useStudyActivity } from '../../../hooks/useStudyActivity';
import type { IStudyContext } from '@studyforge/client-data';

/** Reviewing missed questions counts as study time (ADR 024). */
const REVIEW_CONTEXT: IStudyContext = { surface: 'review' };

interface IStatisticsPageProvider {
  children: ReactNode;
}

export const StatisticsPageProvider: React.FC<IStatisticsPageProvider> = ({
  children,
}) => {
  const statisticsApi = useFetchStatisticsPageData();
  const handlers = useStatisticsPageHandlers(statisticsApi);
  useStatisticsPageEffects(statisticsApi);
  useStudyActivity(REVIEW_CONTEXT);

  const contextValue: IStatisticsPageContext = {
    statisticsApi,
    handlers,
  };

  return (
    <StatisticsPageContext.Provider value={contextValue}>
      {children}
    </StatisticsPageContext.Provider>
  );
};
