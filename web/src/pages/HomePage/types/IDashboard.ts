import type { ArtifactType, ICompletedDashboardArtifact } from '@shared-types';

export type TimeframeKey = 'day' | 'week' | 'month';

export interface IPieChartDatum {
  name: string;
  value: number;
  directoryId: string;
}

export interface IDashboardDateRange {
  startDate: string;
  endDate: string;
  dayCount: number;
}

export interface IActivityHeatmapDay {
  date: string;
  hasActivity: boolean;
  materialTypes: ArtifactType[];
  /** Study time that day, from study sessions or, for older days, recorded activity. */
  recordedSeconds: number;
  /** Study sessions that day; null for days recorded before sessions existed. */
  sessions: number | null;
}

/** One day of study time (ADR 024). */
export interface IStudyTimeDay {
  date: string;
  seconds: number;
  /** Null for days recorded before sessions existed. */
  sessions: number | null;
}

export interface IStudyTimeTotal {
  seconds: number;
  /** Null when no day in the range has session data. */
  sessions: number | null;
}

export interface IGenerationBucket {
  id: string;
  label: string;
  artifacts: ICompletedDashboardArtifact[];
}

export interface IGenerationComparison {
  direction: 'up' | 'down' | 'same';
  delta: number;
  /** The change as shown: "4", or "1 h 05 min" for study time. */
  deltaLabel: string;
  /** "vs 8 in previous 30 days", "vs 3 yesterday", "vs none in previous 7 days" */
  label: string;
  /** Screen-reader sentence, e.g. "Up 4 vs 8 in previous 30 days". */
  summary: string;
}
