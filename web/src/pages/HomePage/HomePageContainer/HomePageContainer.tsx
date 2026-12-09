import { useMemo } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CalendarDays,
  FolderOpen,
  Info,
  Layers,
  PieChart,
  Timer,
} from 'lucide-react';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { DirectoryShareChart } from './DirectoryShareChart';
import { useHomePageContext } from '../context/HomePageContext';
import {
  buildActivityDays,
  countGeneratedInRange,
  directoryShareData,
  formatStudyMinutes,
  generationComparison,
  STUDY_SESSIONS_START_DATE,
  studyTimeByDay,
  studyTimeComparison,
  totalStudyTime,
} from '../utils/dashboardUtils';
import { formatDateWithOptions } from '../../../utils/dateUtils';
import { useAppSelector } from '../../../hooks/redux';
import { ActivityHeatmap } from './ActivityHeatmap';
import { GeneratedArtifactsChart } from './GeneratedArtifactsChart';
import { DashboardPanelState } from './DashboardPanelState';

export const HomePageContainer = () => {
  const {
    api: {
      activity,
      history,
      studyDays,
      studyTimePending,
      directories,
      generations,
      range,
      previousRange,
      historyRange,
    },
    handlers,
  } = useHomePageContext();
  const timeframe = useAppSelector((state) => state.homePage.timeframe);
  const days = useMemo(
    () =>
      buildActivityDays(
        activity.currentData?.stats ?? [],
        range,
        studyDays.currentData?.days ?? [],
      ),
    [activity.currentData, studyDays.currentData, range],
  );
  // The heatmap window covers the previous period too, so both come from it.
  const study = useMemo(() => {
    const sessions = studyDays.currentData?.days ?? [];
    const stats = history.currentData?.stats ?? [];
    const current = totalStudyTime(studyTimeByDay(sessions, stats, range));
    const previous = totalStudyTime(
      studyTimeByDay(sessions, stats, previousRange),
    );
    return {
      current,
      comparison: studyTimeComparison(
        current.seconds,
        previous.seconds,
        range.dayCount,
      ),
    };
  }, [studyDays.currentData, history.currentData, range, previousRange]);
  const studyAvailable =
    Boolean(studyDays.currentData) &&
    !studyDays.error &&
    Boolean(history.currentData) &&
    !history.error;
  const hasEarlierDays = historyRange.startDate < STUDY_SESSIONS_START_DATE;
  const shares = useMemo(
    () =>
      directoryShareData(
        activity.currentData?.stats ?? [],
        directories.currentData?.tree ?? [],
      ),
    [activity.currentData, directories.currentData],
  );
  const generatedCount = useMemo(
    () =>
      countGeneratedInRange(generations.currentData?.artifacts ?? [], range),
    [generations.currentData, range],
  );
  const comparison = useMemo(
    () =>
      generationComparison(
        generatedCount,
        countGeneratedInRange(
          generations.currentData?.artifacts ?? [],
          previousRange,
        ),
        range.dayCount,
      ),
    [generatedCount, generations.currentData, previousRange, range.dayCount],
  );
  const activityAvailable = Boolean(activity.currentData) && !activity.error;
  const shareAvailable =
    activityAvailable && Boolean(directories.currentData) && !directories.error;
  const generationAvailable =
    Boolean(generations.currentData) && !generations.error;
  const summary = [
    {
      title: 'Study time',
      value: studyAvailable ? formatStudyMinutes(study.current.seconds) : '—',
      detail:
        studyAvailable && study.current.sessions !== null
          ? `${study.current.sessions} ${study.current.sessions === 1 ? 'session' : 'sessions'}`
          : undefined,
      description:
        'Time spent studying. Breaks of up to 10 minutes stay in the same session.',
      status: studyTimePending ? 'Study time pending sync' : undefined,
      icon: Timer,
      comparison: studyAvailable ? study.comparison : undefined,
      comparisonTestId: 'study-time-comparison',
    },
    {
      title: 'Days with activity',
      value: activityAvailable
        ? `${days.filter((day) => day.hasActivity).length} / ${range.dayCount}`
        : '—',
      description: 'dates with a saved activity record',
      icon: CalendarDays,
    },
    {
      title: 'Active directories',
      value: shareAvailable ? shares.length : '—',
      description: 'top-level directories with study activity',
      icon: FolderOpen,
    },
    {
      title: 'Artifacts generated',
      value: generationAvailable ? generatedCount : '—',
      description: 'completed artifacts, compared with the previous period',
      icon: Layers,
      comparison: generationAvailable ? comparison : undefined,
      comparisonTestId: 'generated-comparison',
    },
  ];

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 px-4 pb-12 pt-6 md:px-0">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-foreground">
            Dashboard
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Your recorded activity and what you generated.
          </p>
        </div>
        <div
          className="flex gap-1 rounded-lg bg-muted p-1"
          role="group"
          aria-label="Dashboard date filter"
        >
          {[
            { id: 'day', label: 'Today' },
            { id: 'week', label: '7 days' },
            { id: 'month', label: '30 days' },
          ].map((option) => (
            <Button
              key={option.id}
              variant={timeframe === option.id ? 'secondary' : 'ghost'}
              size="sm"
              className="h-8 px-3 text-xs"
              aria-pressed={timeframe === option.id}
              onClick={() => handlers.handleTimeframeChange(option.id)}
            >
              {option.label}
            </Button>
          ))}
        </div>
      </header>
      <section
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
        aria-label="Activity summary"
      >
        {summary.map((item) => (
          <Card key={item.title}>
            <CardContent className="p-4">
              <p className="flex items-center gap-2 text-[11px] uppercase tracking-wide text-muted-foreground">
                <item.icon className="h-3.5 w-3.5" aria-hidden="true" />
                {item.title}
              </p>
              <p className="mt-2 flex flex-wrap items-baseline gap-x-3 text-2xl font-semibold tracking-tight">
                {item.value}
                {item.detail && (
                  <span className="text-xs font-normal text-muted-foreground">
                    {item.detail}
                  </span>
                )}
                {item.comparison && (
                  <span
                    className="flex items-center gap-1 text-xs font-normal text-muted-foreground"
                    aria-label={item.comparison.summary}
                    data-testid={item.comparisonTestId}
                  >
                    {item.comparison.direction === 'up' && (
                      <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {item.comparison.direction === 'down' && (
                      <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {item.comparison.direction === 'same'
                      ? 'No change'
                      : item.comparison.deltaLabel}
                  </span>
                )}
              </p>
              {item.comparison && (
                <p
                  className="mt-1 text-xs text-muted-foreground"
                  aria-hidden="true"
                >
                  {item.comparison.label}
                </p>
              )}
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                {item.description}
              </p>
              {item.status && (
                <p role="status" className="mt-1 text-xs text-muted-foreground">
                  {item.status}
                </p>
              )}
            </CardContent>
          </Card>
        ))}
      </section>
      <ActivityHeatmap />
      <div className="grid gap-5 lg:grid-cols-2">
        <Card aria-busy={activity.isFetching || directories.isFetching}>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <PieChart
                className="h-4 w-4 text-muted-foreground"
                aria-hidden="true"
              />
              Directory Share
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              Share of the time spent in each material · select a directory to
              open its subfolders.
            </p>
          </CardHeader>
          <CardContent>
            {activity.error || directories.error ? (
              <DashboardPanelState
                error
                message="Could not load Directory Share."
                onRetry={() => {
                  activity.refetch();
                  directories.refetch();
                }}
              />
            ) : !shareAvailable ? (
              <DashboardPanelState loading message="Loading Directory Share…" />
            ) : (
              <DirectoryShareChart
                stats={activity.currentData?.stats ?? []}
                tree={directories.currentData?.tree ?? []}
              />
            )}
            <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
              Proportions reflect tracker estimates. Percentages are shown
              throughout.
            </p>
          </CardContent>
        </Card>
        <GeneratedArtifactsChart />
      </div>
      <p className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>
          Generation and study activity are separate. Dates use your time zone.
          Study time is saved every couple of minutes.
          {hasEarlierDays &&
            ` Sessions are recorded from ${formatDateWithOptions(STUDY_SESSIONS_START_DATE, 'MMM d, yyyy')}; earlier days show recorded minutes.`}
        </span>
      </p>
    </div>
  );
};
