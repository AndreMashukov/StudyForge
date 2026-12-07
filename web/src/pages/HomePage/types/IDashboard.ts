import type { ArtifactType, ICompletedDashboardArtifact } from '@shared-types';

export interface IDashboardDateRange {
  startDate: string;
  endDate: string;
  dayCount: number;
}

export interface IActivityHeatmapDay {
  date: string;
  hasActivity: boolean;
  materialTypes: ArtifactType[];
  recordedSeconds: number;
}

export interface IGenerationBucket {
  id: string;
  label: string;
  artifacts: ICompletedDashboardArtifact[];
}

export interface IGenerationComparison {
  direction: 'up' | 'down' | 'same';
  delta: number;
  /** "vs 8 in previous 30 days", "vs 3 yesterday", "vs none in previous 7 days" */
  label: string;
  /** Screen-reader sentence, e.g. "Up 4 vs 8 in previous 30 days". */
  summary: string;
}
