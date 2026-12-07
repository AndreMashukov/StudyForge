import type { IStudyDay } from '@studyforge/client-data/studyTimeMutations';
import type {
  ArtifactType,
  DirectoryTreeNode,
  ICompletedDashboardArtifact,
  InteractionStat,
} from '@shared-types';
import type {
  IActivityHeatmapDay,
  IDashboardDateRange,
  IGenerationBucket,
  IGenerationComparison,
  IPieChartDatum,
  IStudyTimeDay,
  IStudyTimeTotal,
  TimeframeKey,
} from '../types/IDashboard';
import {
  formatDateWithOptions,
  formatLocalDay,
} from '../../../utils/dateUtils';

/**
 * The first day study time is recorded as sessions (ADR 024). Earlier days only
 * have the older per-material estimate, which is shown as minutes.
 */
export const STUDY_SESSIONS_START_DATE = '2026-12-07';

export const HEATMAP_DAY_COUNT = 153;
export const HEATMAP_ACTIVITY_LABELS = [
  'No record',
  'Light recorded activity',
  'Moderate recorded activity',
  'High recorded activity',
  'Very high recorded activity',
];
export const DASHBOARD_MATERIAL_TYPES: ArtifactType[] = [
  'document',
  'quiz',
  'flashcardSet',
  'slideDeck',
  'diagramQuiz',
  'sequenceQuiz',
  'matchQuiz',
];
export const GENERATED_ARTIFACT_TYPES: ICompletedDashboardArtifact['artifactType'][] =
  [
    'quiz',
    'flashcardSet',
    'slideDeck',
    'diagramQuiz',
    'sequenceQuiz',
    'matchQuiz',
  ];
export const DASHBOARD_TYPE_LABELS: Record<ArtifactType, string> = {
  document: 'Documents',
  quiz: 'Quizzes',
  flashcardSet: 'Flashcard sets',
  slideDeck: 'Slide decks',
  diagramQuiz: 'Diagram quizzes',
  sequenceQuiz: 'Sequence quizzes',
  matchQuiz: 'Match quizzes',
};

export function shiftReportingDay(date: string, days: number): string {
  // Calendar arithmetic on a `YYYY-MM-DD` day: the time zone plays no part.
  const result = new Date(`${date}T12:00:00Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

export function dashboardDateRange(
  endDate: string,
  dayCount: number,
): IDashboardDateRange {
  return {
    startDate: shiftReportingDay(endDate, 1 - dayCount),
    endDate,
    dayCount,
  };
}

export function dashboardFilteredRange(
  endDate: string,
  timeframe: TimeframeKey,
): IDashboardDateRange {
  return dashboardDateRange(
    endDate,
    timeframe === 'day' ? 1 : timeframe === 'week' ? 7 : 30,
  );
}

export function previousDashboardRange(
  range: IDashboardDateRange,
): IDashboardDateRange {
  return dashboardDateRange(
    shiftReportingDay(range.startDate, -1),
    range.dayCount,
  );
}

export function reportingDates(range: IDashboardDateRange): string[] {
  return Array.from({ length: range.dayCount }, (_, i) =>
    shiftReportingDay(range.startDate, i),
  );
}

/** Minutes the older tracker recorded per day; each folder's own time counts once. */
function legacySecondsByDay(
  stats: InteractionStat[],
  dates: Set<string>,
): Map<string, number> {
  const byDay = new Map<string, number>();
  const directoryDurations = new Map<string, number>();
  for (const stat of stats) {
    if (!dates.has(stat.date)) continue;
    // totalSeconds includes ancestor rollups; ownSeconds counts each directory's activity once.
    const key = `${stat.directoryId}:${stat.date}`;
    const previous = directoryDurations.get(key) ?? 0;
    const duration = Number.isFinite(stat.ownSeconds)
      ? Math.max(0, stat.ownSeconds)
      : 0;
    if (duration > previous) {
      byDay.set(stat.date, (byDay.get(stat.date) ?? 0) + duration - previous);
      directoryDurations.set(key, duration);
    }
  }
  return byDay;
}

/**
 * Study time for every day of the range (ADR 024). A day with a study-session
 * record uses it. Older days use the recorded estimate, with no session count.
 */
export function studyTimeByDay(
  studyDays: IStudyDay[],
  legacyStats: InteractionStat[],
  range: IDashboardDateRange,
): IStudyTimeDay[] {
  const dates = reportingDates(range);
  const sessions = new Map(studyDays.map((day) => [day.date, day]));
  const legacy = legacySecondsByDay(legacyStats, new Set(dates));
  return dates.map((date) => {
    const day = sessions.get(date);
    if (day)
      return { date, seconds: day.totalSeconds, sessions: day.sessionCount };
    return { date, seconds: legacy.get(date) ?? 0, sessions: null };
  });
}

export function totalStudyTime(days: IStudyTimeDay[]): IStudyTimeTotal {
  const withSessions = days.filter((day) => day.sessions !== null);
  return {
    seconds: days.reduce((sum, day) => sum + day.seconds, 0),
    sessions: withSessions.length
      ? withSessions.reduce((sum, day) => sum + (day.sessions ?? 0), 0)
      : null,
  };
}

export function buildActivityDays(
  stats: InteractionStat[],
  range: IDashboardDateRange,
  studyDays: IStudyDay[] = [],
): IActivityHeatmapDay[] {
  const time = new Map(
    studyTimeByDay(studyDays, stats, range).map((day) => [day.date, day]),
  );
  const dates = new Map<string, IActivityHeatmapDay>(
    reportingDates(range).map((date) => {
      const day = time.get(date);
      return [
        date,
        {
          date,
          hasActivity: (day?.seconds ?? 0) > 0,
          materialTypes: [],
          recordedSeconds: day?.seconds ?? 0,
          sessions: day?.sessions ?? null,
        },
      ];
    }),
  );
  for (const stat of stats) {
    const day = dates.get(stat.date);
    if (!day) continue;
    const types = DASHBOARD_MATERIAL_TYPES.filter(
      (type) =>
        Number.isFinite(stat.byArtifactType[type]) &&
        stat.byArtifactType[type] > 0,
    );
    day.hasActivity ||=
      (Number.isFinite(stat.totalSeconds) && stat.totalSeconds > 0) ||
      (Number.isFinite(stat.ownSeconds) && stat.ownSeconds > 0) ||
      types.length > 0;
    day.materialTypes = [...new Set([...day.materialTypes, ...types])];
  }
  return [...dates.values()];
}

/** "<1 min", "43 min", "1 h 05 min". */
export function formatStudyMinutes(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0 min';
  const minutes = Math.round(seconds / 60);
  if (minutes < 1) return '<1 min';
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`;
}

export function heatmapActivityLevel(day: IActivityHeatmapDay): number {
  if (!day.hasActivity) return 0;
  // Stable bands keep a day's shade independent of the other dates in the history window.
  if (day.recordedSeconds <= 300) return 1;
  if (day.recordedSeconds <= 900) return 2;
  if (day.recordedSeconds <= 1800) return 3;
  return 4;
}

export function heatmapActivityDescription(day: IActivityHeatmapDay): string {
  if (day.hasActivity && day.recordedSeconds <= 0)
    return 'Activity recorded; intensity unavailable';
  if (day.recordedSeconds > 0) {
    const time = formatStudyMinutes(day.recordedSeconds);
    if (day.sessions === null) return `about ${time}`;
    return `${time} · ${day.sessions} ${day.sessions === 1 ? 'session' : 'sessions'}`;
  }
  return HEATMAP_ACTIVITY_LABELS[heatmapActivityLevel(day)];
}

export function directoryShareData(
  stats: InteractionStat[],
  tree: DirectoryTreeNode[],
): IPieChartDatum[] {
  const roots = new Map(
    tree.map((node) => [node.directory.id, node.directory.name]),
  );
  const totals = new Map<string, number>();
  for (const stat of stats) {
    if (
      !roots.has(stat.directoryId) ||
      !Number.isFinite(stat.totalSeconds) ||
      stat.totalSeconds <= 0
    )
      continue;
    totals.set(
      stat.directoryId,
      (totals.get(stat.directoryId) ?? 0) + stat.totalSeconds,
    );
  }
  return [...totals]
    .map(([directoryId, value]) => ({
      directoryId,
      name: roots.get(directoryId) ?? 'Unknown directory',
      value,
    }))
    .sort((a, b) => b.value - a.value);
}

function uniqueArtifactsInRange(
  artifacts: ICompletedDashboardArtifact[],
  range: IDashboardDateRange,
): ICompletedDashboardArtifact[] {
  const unique = new Map<string, ICompletedDashboardArtifact>();
  for (const artifact of artifacts) {
    const day = formatLocalDay(artifact.completedAt);
    if (day >= range.startDate && day <= range.endDate)
      unique.set(`${artifact.artifactType}:${artifact.id}`, artifact);
  }
  return [...unique.values()];
}

export function countGeneratedInRange(
  artifacts: ICompletedDashboardArtifact[],
  range: IDashboardDateRange,
): number {
  return uniqueArtifactsInRange(artifacts, range).length;
}

function periodComparison(
  current: number,
  previous: number,
  dayCount: number,
  format: (value: number) => string,
): IGenerationComparison {
  const delta = Math.abs(current - previous);
  const deltaLabel = format(delta);
  const direction =
    current > previous ? 'up' : current < previous ? 'down' : 'same';
  const before = previous === 0 ? 'none' : format(previous);
  const label =
    dayCount === 1
      ? `vs ${before} yesterday`
      : `vs ${before} in previous ${dayCount} days`;
  return {
    direction,
    delta,
    deltaLabel,
    label,
    summary:
      direction === 'same'
        ? `No change ${label}`
        : `${direction === 'up' ? 'Up' : 'Down'} ${deltaLabel} ${label}`,
  };
}

export function generationComparison(
  current: number,
  previous: number,
  dayCount: number,
): IGenerationComparison {
  return periodComparison(current, previous, dayCount, String);
}

/** Study time against the previous period, in minutes ("Up 1 h 05 min vs 2 h 10 min in previous 7 days"). */
export function studyTimeComparison(
  currentSeconds: number,
  previousSeconds: number,
  dayCount: number,
): IGenerationComparison {
  return periodComparison(
    currentSeconds,
    previousSeconds,
    dayCount,
    formatStudyMinutes,
  );
}

export function generationBuckets(
  artifacts: ICompletedDashboardArtifact[],
  range: IDashboardDateRange,
  grouping: 'date' | 'type',
): IGenerationBucket[] {
  const rows = uniqueArtifactsInRange(artifacts, range);
  if (grouping === 'type')
    return GENERATED_ARTIFACT_TYPES.map((type) => ({
      id: type,
      label: DASHBOARD_TYPE_LABELS[type],
      artifacts: rows.filter((row) => row.artifactType === type),
    }));
  const weekly = range.dayCount === 30;
  const starts = reportingDates(range).filter(
    (date, index) =>
      !weekly || index === 0 || new Date(`${date}T12:00:00Z`).getUTCDay() === 1,
  );
  return starts.map((date, index) => {
    const last = weekly
      ? starts[index + 1]
        ? shiftReportingDay(starts[index + 1], -1)
        : range.endDate
      : date;
    return {
      id: date,
      label:
        date === last
          ? formatDateWithOptions(date, 'MMM d')
          : `${formatDateWithOptions(date, 'MMM d')}–${formatDateWithOptions(last, 'MMM d')}`,
      artifacts: rows.filter((row) => {
        const day = formatLocalDay(row.completedAt);
        return day >= date && day <= last;
      }),
    };
  });
}

export function artifactPath(artifact: ICompletedDashboardArtifact): string {
  const prefixes: Record<ICompletedDashboardArtifact['artifactType'], string> =
    {
      quiz: 'quiz',
      flashcardSet: 'flashcards',
      slideDeck: 'slides',
      diagramQuiz: 'diagram-quiz',
      sequenceQuiz: 'sequence-quiz',
      matchQuiz: 'match-quiz',
    };
  return `/${prefixes[artifact.artifactType]}/${encodeURIComponent(artifact.id)}`;
}
