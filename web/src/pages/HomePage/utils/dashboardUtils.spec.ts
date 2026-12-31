import { describe, expect, it } from 'vitest';
import { formatLocalDay } from '../../../utils/dateUtils';
import type {
  DirectoryTreeNode,
  ICompletedDashboardArtifact,
  InteractionStat,
} from '@shared-types';
import {
  buildActivityDays,
  countGeneratedInRange,
  dashboardDateRange,
  dashboardFilteredRange,
  directoryShareData,
  generationBuckets,
  generationComparison,
  HEATMAP_DAY_COUNT,
  heatmapActivityDescription,
  heatmapActivityIntensity,
  maxDailyStudySeconds,
  previousDashboardRange,
  studyTimeByDay,
  studyTimeComparison,
  totalStudyTime,
  formatStudyMinutes,
  shiftReportingDay,
} from './dashboardUtils';

function stat(overrides: Partial<InteractionStat> = {}): InteractionStat {
  return {
    id: 'root_2026-11-14',
    userId: 'u',
    directoryId: 'root',
    date: '2026-11-14',
    totalSeconds: 60,
    ownSeconds: 0,
    sessionCount: 8,
    byArtifactType: {
      document: 60,
      quiz: 0,
      flashcardSet: 0,
      slideDeck: 0,
      diagramQuiz: 0,
      sequenceQuiz: 0,
      matchQuiz: 0,
    },
    ...overrides,
  };
}
/** A completion time on the learner's local clock, whatever time zone the tests run in. */
function local(isoWithoutZone: string): string {
  return new Date(isoWithoutZone).toISOString();
}

function artifact(
  overrides: Partial<ICompletedDashboardArtifact> = {},
): ICompletedDashboardArtifact {
  return {
    id: 'same',
    title: 'Quiz',
    artifactType: 'quiz',
    completedAt: local('2026-11-14T23:59:59'),
    ...overrides,
  };
}

describe('dashboard reporting dates', () => {
  it('uses the fixed contribution history independently of the selected range', () => {
    const history = dashboardDateRange('2026-11-14', HEATMAP_DAY_COUNT);
    expect(history).toEqual({
      startDate: '2026-06-15',
      endDate: '2026-11-14',
      dayCount: 153,
    });
    expect(dashboardFilteredRange('2026-11-14', 'week').startDate).toBe(
      '2026-11-08',
    );
    expect(dashboardFilteredRange('2026-11-14', 'day').startDate).toBe(
      '2026-11-14',
    );
    expect(history.startDate).toBe('2026-06-15');
  });
  it('crosses month, year, and leap-day boundaries as calendar days', () => {
    expect(shiftReportingDay('2027-01-01', -1)).toBe('2026-12-31');
    expect(shiftReportingDay('2024-03-01', -1)).toBe('2024-02-29');
  });
});

it("uses the learner's local day for timestamps near midnight", () => {
  expect(formatLocalDay(new Date(2026, 10, 15, 0, 30))).toBe('2026-11-15');
  expect(formatLocalDay(new Date(2026, 10, 14, 23, 30))).toBe('2026-11-14');
});

describe('recorded activity', () => {
  it('uses duration for intensity even when the same five material types were recorded', () => {
    const types = {
      ...stat().byArtifactType,
      document: 1,
      quiz: 1,
      flashcardSet: 1,
      slideDeck: 1,
      diagramQuiz: 1,
    };
    const range = dashboardDateRange('2026-11-14', 1);
    const brief = buildActivityDays(
      [stat({ ownSeconds: 60, byArtifactType: types })],
      range,
    );
    const longer = buildActivityDays(
      [
        stat({
          totalSeconds: 100_000,
          ownSeconds: 100_000,
          byArtifactType: {
            ...types,
            document: 80_000,
            quiz: 10_000,
            flashcardSet: 8_000,
            slideDeck: 1_000,
            diagramQuiz: 1_000,
          },
        }),
      ],
      range,
    );
    expect(brief[0].materialTypes).toHaveLength(5);
    expect(longer[0].materialTypes).toEqual(brief[0].materialTypes);
    const max = maxDailyStudySeconds([...brief, ...longer]);
    expect(max).toBe(100_000);
    expect(heatmapActivityIntensity(brief[0], max)).toBeLessThan(25);
    expect(heatmapActivityIntensity(longer[0], max)).toBe(90);
  });
  it('deduplicates dates and types and ignores ancestor durations and flush counts', () => {
    const range = dashboardDateRange('2026-11-14', 2);
    const rows = [
      stat(),
      stat({
        directoryId: 'child',
        ownSeconds: 60,
        sessionCount: 999,
        totalSeconds: 20_000,
      }),
      stat({
        directoryId: 'other',
        byArtifactType: { ...stat().byArtifactType, quiz: 400 },
      }),
    ];
    const days = buildActivityDays(rows, range);
    expect(days[0]).toEqual({
      date: '2026-11-13',
      hasActivity: false,
      materialTypes: [],
      recordedSeconds: 0,
      sessions: null,
    });
    expect(days[1]).toEqual({
      date: '2026-11-14',
      hasActivity: true,
      materialTypes: ['document', 'quiz'],
      recordedSeconds: 60,
      sessions: null,
    });
    expect(
      buildActivityDays(
        rows.map((row) => ({ ...row, totalSeconds: 1, sessionCount: 1 })),
        range,
      ),
    ).toEqual(days);
  });
  it('counts direct directory activity once without parent or duplicate inflation', () => {
    const range = dashboardDateRange('2026-11-14', 1);
    const parent = stat({
      directoryId: 'parent',
      ownSeconds: 30,
      totalSeconds: 630,
    });
    const child = stat({
      directoryId: 'child',
      ownSeconds: 600,
      totalSeconds: 600,
    });
    const day = buildActivityDays(
      [
        parent,
        child,
        child,
        stat({ directoryId: 'grandparent', totalSeconds: 630, ownSeconds: 0 }),
      ],
      range,
    )[0];
    expect(day.recordedSeconds).toBe(630);
    expect(heatmapActivityIntensity(day, 1260)).toBe(55);
  });
  it('scales the colors to the busiest day even when every day exceeds 30 minutes', () => {
    const range = dashboardDateRange('2026-11-14', 5);
    const days = buildActivityDays(
      [3600, 7200, 10800, 14400].map((ownSeconds, index) =>
        stat({
          date: shiftReportingDay(range.startDate, index + 1),
          ownSeconds,
        }),
      ),
      range,
    );
    const max = maxDailyStudySeconds(days);
    expect(max).toBe(14400);
    expect(days.map((day) => heatmapActivityIntensity(day, max))).toEqual([
      0, 37.5, 55, 72.5, 90,
    ]);
    expect(heatmapActivityDescription(days[1])).toBe('about 1 h 00 min');
    expect(heatmapActivityIntensity(days[4], 28800)).toBe(55);
  });
  it('ignores invalid durations and labels activity with unavailable duration', () => {
    const range = dashboardDateRange('2026-11-14', 1);
    const day = buildActivityDays(
      [
        stat({ ownSeconds: NaN }),
        stat({ directoryId: 'other', ownSeconds: -100 }),
      ],
      range,
    )[0];
    expect(day.recordedSeconds).toBe(0);
    expect(heatmapActivityDescription(day)).toBe(
      'Activity recorded; intensity unavailable',
    );
    expect(maxDailyStudySeconds([day])).toBe(0);
    expect(heatmapActivityIntensity(day, 0)).toBe(20);
    expect(heatmapActivityIntensity(buildActivityDays([], range)[0], 0)).toBe(
      0,
    );
  });
  it('keeps saved activity with missing type information without inventing a type', () => {
    const days = buildActivityDays(
      [stat({ byArtifactType: { ...stat().byArtifactType, document: 0 } })],
      dashboardDateRange('2026-11-14', 1),
    );
    expect(days[0].hasActivity).toBe(true);
    expect(days[0].materialTypes).toEqual([]);
  });
  it('does not include records outside the reporting window', () => {
    expect(
      buildActivityDays(
        [stat({ date: '2026-11-15' })],
        dashboardDateRange('2026-11-14', 1),
      )[0].hasActivity,
    ).toBe(false);
  });
  it('uses top-level rollups once for Directory Share', () => {
    const tree: DirectoryTreeNode[] = [
      { directory: { id: 'root', name: 'Root' }, children: [] },
    ].map((node) => ({
      ...node,
      directory: {
        userId: 'u',
        parentId: null,
        level: 0,
        path: '/',
        documentCount: 0,
        childCount: 0,
        quizCount: 0,
        flashcardSetCount: 0,
        slideDeckCount: 0,
        diagramQuizCount: 0,
        ruleIds: [],
        createdAt: new Date(),
        updatedAt: new Date(),
        ...node.directory,
      },
    }));
    expect(
      directoryShareData(
        [
          stat({ totalSeconds: 120 }),
          stat({ directoryId: 'child', totalSeconds: 90, ownSeconds: 90 }),
        ],
        tree,
      ),
    ).toEqual([{ directoryId: 'root', name: 'Root', value: 120 }]);
    expect(directoryShareData([stat()], [])).toEqual([]);
  });
});

describe('completed artifact counts', () => {
  it('deduplicates type + ID but keeps the same ID in different artifact collections', () => {
    const buckets = generationBuckets(
      [artifact(), artifact(), artifact({ artifactType: 'flashcardSet' })],
      dashboardDateRange('2026-11-14', 1),
      'type',
    );
    expect(buckets.reduce((sum, row) => sum + row.artifacts.length, 0)).toBe(2);
  });
  it('uses local completion days and excludes the next day', () => {
    const buckets = generationBuckets(
      [
        artifact(),
        artifact({ id: 'tomorrow', completedAt: local('2026-11-15T00:00:00') }),
        artifact({
          id: 'yesterday',
          completedAt: local('2026-11-13T23:59:59'),
        }),
      ],
      dashboardDateRange('2026-11-14', 1),
      'date',
    );
    expect(buckets[0].artifacts.map((row) => row.id)).toEqual(['same']);
  });
  it('groups the 30-day view into Monday–Sunday weeks with clipped edge weeks', () => {
    const range = dashboardDateRange('2026-11-14', 30);
    const rows = [
      artifact({ id: 'first', completedAt: local('2026-10-16T00:00:00') }),
      artifact({ id: 'sunday', completedAt: local('2026-10-18T23:59:59') }),
      artifact({ id: 'boundary', completedAt: local('2026-10-19T00:00:00') }),
      artifact(),
    ];
    const dates = generationBuckets(rows, range, 'date');
    expect(dates.map((bucket) => bucket.label)).toEqual([
      'Oct 16–Oct 18',
      'Oct 19–Oct 25',
      'Oct 26–Nov 1',
      'Nov 2–Nov 8',
      'Nov 9–Nov 14',
    ]);
    expect(dates[0].artifacts.map((row) => row.id)).toEqual([
      'first',
      'sunday',
    ]);
    expect(dates[0].artifacts[0].id).toBe('first');
    expect(dates[1].artifacts[0].id).toBe('boundary');
    expect(dates.reduce((sum, row) => sum + row.artifacts.length, 0)).toBe(
      generationBuckets(rows, range, 'type').reduce(
        (sum, row) => sum + row.artifacts.length,
        0,
      ),
    );
  });
  it('allows six calendar buckets when a 30-day range starts on Sunday', () => {
    const range = dashboardDateRange('2026-11-30', 30);
    const buckets = generationBuckets([], range, 'date');
    expect(buckets.map((bucket) => bucket.label)).toEqual([
      'Nov 1',
      'Nov 2–Nov 8',
      'Nov 9–Nov 15',
      'Nov 16–Nov 22',
      'Nov 23–Nov 29',
      'Nov 30',
    ]);
  });
  it('keeps the 7-day view grouped by individual days', () => {
    const buckets = generationBuckets(
      [],
      dashboardDateRange('2026-11-14', 7),
      'date',
    );
    expect(buckets.map((bucket) => bucket.label)).toEqual([
      'Nov 8',
      'Nov 9',
      'Nov 10',
      'Nov 11',
      'Nov 12',
      'Nov 13',
      'Nov 14',
    ]);
  });
  it('aligns weeks across year boundaries without including out-of-range completions', () => {
    const range = dashboardDateRange('2027-01-14', 30);
    const buckets = generationBuckets(
      [
        artifact({ id: 'before', completedAt: local('2026-12-15T23:59:59') }),
        artifact({ id: 'sunday', completedAt: local('2027-01-03T23:59:59') }),
        artifact({ id: 'monday', completedAt: local('2027-01-04T00:00:00') }),
        artifact({ id: 'after', completedAt: local('2027-01-15T00:00:00') }),
      ],
      range,
      'date',
    );
    expect(
      buckets
        .find((bucket) => bucket.label === 'Dec 28–Jan 3')
        ?.artifacts.map((row) => row.id),
    ).toEqual(['sunday']);
    expect(
      buckets
        .find((bucket) => bucket.label === 'Jan 4–Jan 10')
        ?.artifacts.map((row) => row.id),
    ).toEqual(['monday']);
    expect(
      buckets.flatMap((bucket) => bucket.artifacts).map((row) => row.id),
    ).toEqual(['sunday', 'monday']);
  });
});

describe('previous-period comparison', () => {
  it('ends the day before the range and has the same length', () => {
    expect(previousDashboardRange(dashboardDateRange('2026-11-14', 1))).toEqual(
      {
        startDate: '2026-11-13',
        endDate: '2026-11-13',
        dayCount: 1,
      },
    );
    expect(previousDashboardRange(dashboardDateRange('2026-11-14', 7))).toEqual(
      {
        startDate: '2026-11-01',
        endDate: '2026-11-07',
        dayCount: 7,
      },
    );
  });
  it('crosses a month boundary for the 30-day range', () => {
    expect(
      previousDashboardRange(dashboardDateRange('2026-11-14', 30)),
    ).toEqual({ startDate: '2026-09-16', endDate: '2026-10-15', dayCount: 30 });
  });
  it('counts each artifact once and only inside the range', () => {
    const range = dashboardDateRange('2026-11-14', 1);
    expect(
      countGeneratedInRange(
        [
          artifact(),
          artifact(),
          artifact({
            id: 'yesterday',
            completedAt: local('2026-11-13T23:59:59'),
          }),
        ],
        range,
      ),
    ).toBe(1);
  });
  it('reports up, down, same with the previous number', () => {
    expect(generationComparison(12, 8, 30)).toMatchObject({
      direction: 'up',
      delta: 4,
      label: 'vs 8 in previous 30 days',
      summary: 'Up 4 vs 8 in previous 30 days',
    });
    expect(generationComparison(5, 7, 7)).toMatchObject({
      direction: 'down',
      delta: 2,
      label: 'vs 7 in previous 7 days',
    });
    expect(generationComparison(3, 3, 1)).toMatchObject({
      direction: 'same',
      delta: 0,
      label: 'vs 3 yesterday',
      summary: 'No change vs 3 yesterday',
    });
  });
  it('says "none" when the previous period had nothing', () => {
    expect(generationComparison(4, 0, 7)).toMatchObject({
      direction: 'up',
      delta: 4,
      label: 'vs none in previous 7 days',
    });
  });
});

describe('study time', () => {
  const range = dashboardDateRange('2026-12-10', 3);
  it('uses study sessions where a day has them and the recorded estimate before', () => {
    const days = studyTimeByDay(
      [{ date: '2026-12-10', totalSeconds: 2580, sessionCount: 2 }],
      [
        stat({ date: '2026-12-08', ownSeconds: 1200 }),
        // The same day also has an estimate: sessions win, so nothing counts twice.
        stat({ date: '2026-12-10', ownSeconds: 9000 }),
      ],
      range,
    );
    expect(days).toEqual([
      { date: '2026-12-08', seconds: 1200, sessions: null },
      { date: '2026-12-09', seconds: 0, sessions: null },
      { date: '2026-12-10', seconds: 2580, sessions: 2 },
    ]);
  });
  it('totals minutes and sessions, and hides sessions when no day has them', () => {
    expect(
      totalStudyTime([
        { date: 'a', seconds: 600, sessions: 1 },
        { date: 'b', seconds: 300, sessions: null },
        { date: 'c', seconds: 60, sessions: 2 },
      ]),
    ).toEqual({ seconds: 960, sessions: 3 });
    expect(
      totalStudyTime([{ date: 'a', seconds: 300, sessions: null }]),
    ).toEqual({ seconds: 300, sessions: null });
  });
  it('shows minutes, hours and under a minute', () => {
    expect(formatStudyMinutes(0)).toBe('0 min');
    expect(formatStudyMinutes(20)).toBe('<1 min');
    expect(formatStudyMinutes(43 * 60)).toBe('43 min');
    expect(formatStudyMinutes(65 * 60)).toBe('1 h 05 min');
    expect(formatStudyMinutes(120 * 60)).toBe('2 h 00 min');
  });
  it('describes a study day with minutes and sessions', () => {
    const days = buildActivityDays([], dashboardDateRange('2026-12-10', 1), [
      { date: '2026-12-10', totalSeconds: 2580, sessionCount: 2 },
    ]);
    expect(heatmapActivityDescription(days[0])).toBe('43 min · 2 sessions');
    expect(heatmapActivityIntensity(days[0], maxDailyStudySeconds(days))).toBe(
      90,
    );
    const one = buildActivityDays([], dashboardDateRange('2026-12-10', 1), [
      { date: '2026-12-10', totalSeconds: 600, sessionCount: 1 },
    ]);
    expect(heatmapActivityDescription(one[0])).toBe('10 min · 1 session');
  });
  it('compares with the previous period in minutes', () => {
    expect(studyTimeComparison(125 * 60, 60 * 60, 7)).toMatchObject({
      direction: 'up',
      deltaLabel: '1 h 05 min',
      label: 'vs 1 h 00 min in previous 7 days',
      summary: 'Up 1 h 05 min vs 1 h 00 min in previous 7 days',
    });
    expect(studyTimeComparison(10 * 60, 0, 1)).toMatchObject({
      direction: 'up',
      label: 'vs none yesterday',
    });
  });
});

describe('generated artifacts use local days', () => {
  it('counts an artifact on the day it was completed for the learner', () => {
    const late = new Date(2026, 10, 14, 23, 30);
    const early = new Date(2026, 10, 15, 0, 30);
    const artifacts = [late, early].map((completedAt, index) => ({
      id: `a${index}`,
      artifactType: 'quiz' as const,
      title: 'Quiz',
      completedAt: completedAt.toISOString(),
    }));
    const day = (date: string) => dashboardDateRange(date, 1);
    expect(countGeneratedInRange(artifacts, day('2026-11-14'))).toBe(1);
    expect(countGeneratedInRange(artifacts, day('2026-11-15'))).toBe(1);
  });
});
