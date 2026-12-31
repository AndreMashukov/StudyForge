import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { CalendarDays, ChartLine } from 'lucide-react';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '../../../../components/ui/Card';
import { Button } from '../../../../components/ui/Button';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '../../../../components/ui/Tooltip';
import { useHomePageContext } from '../../context/HomePageContext';
import {
  buildActivityDays,
  DASHBOARD_TYPE_LABELS,
  heatmapActivityDescription,
  heatmapActivityIntensity,
  maxDailyStudySeconds,
  formatStudyMinutes,
  shiftReportingDay,
} from '../../utils/dashboardUtils';
import { formatDateWithOptions } from '../../../../utils/dateUtils';
import { cn } from '../../../../lib/utils';
import { DashboardPanelState } from '../DashboardPanelState';
import { heatmapColor, heatmapStyles } from './ActivityHeatmap.styles';
import { DailyStudyTimeChart } from './DailyStudyTimeChart';

type ActivityView = 'heatmap' | 'line';

const ACTIVITY_VIEW_STORAGE_KEY = 'sf-dashboard-activity-view';

function readActivityView(): ActivityView {
  try {
    return window.localStorage.getItem(ACTIVITY_VIEW_STORAGE_KEY) === 'line'
      ? 'line'
      : 'heatmap';
  } catch {
    return 'heatmap';
  }
}

export const ActivityHeatmap = () => {
  const {
    api: { history, studyDays, historyRange, range },
  } = useHomePageContext();
  const [view, setView] = useState<ActivityView>(readActivityView);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const date =
    selectedDate &&
    selectedDate >= historyRange.startDate &&
    selectedDate <= historyRange.endDate
      ? selectedDate
      : historyRange.endDate;
  const scrollRef = useRef<HTMLDivElement>(null);
  const buttonsRef = useRef(new Map<string, HTMLButtonElement>());
  const days = useMemo(
    () =>
      buildActivityDays(
        history.currentData?.stats ?? [],
        historyRange,
        studyDays.currentData?.days ?? [],
      ),
    [history.currentData, studyDays.currentData, historyRange],
  );
  const maxSeconds = maxDailyStudySeconds(days);
  const padding =
    (new Date(`${historyRange.startDate}T12:00:00Z`).getUTCDay() + 6) % 7;
  const weekCount = Math.ceil((padding + days.length) / 7);
  const months = days.flatMap((day, index) =>
    index === 0 || day.date.endsWith('-01')
      ? [{ date: day.date, column: Math.floor((index + padding) / 7) + 1 }]
      : [],
  );
  const selected = days.find((day) => day.date === date);
  const loading =
    (!history.currentData && !history.error) ||
    (!studyDays.currentData && !studyDays.error);

  const available = !loading && !history.error && !studyDays.error;

  useEffect(() => {
    if (available && view === 'heatmap' && scrollRef.current)
      scrollRef.current.scrollLeft = scrollRef.current.scrollWidth;
  }, [available, view, historyRange.endDate]);

  const handleViewChange = (nextView: ActivityView) => {
    setView(nextView);
    try {
      window.localStorage.setItem(ACTIVITY_VIEW_STORAGE_KEY, nextView);
    } catch {
      // Switching views still works when browser storage is unavailable.
    }
  };

  const handleCellKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    current: string,
  ) => {
    const weekday = (new Date(`${current}T12:00:00Z`).getUTCDay() + 6) % 7;
    const offsets: Record<string, number> = {
      ArrowLeft: -7,
      ArrowRight: 7,
      ArrowUp: -1,
      ArrowDown: 1,
      Home: -weekday,
      End: 6 - weekday,
    };
    const offset = offsets[event.key];
    if (offset === undefined) return;
    event.preventDefault();
    const next = shiftReportingDay(current, offset);
    if (next < historyRange.startDate || next > historyRange.endDate) return;
    setSelectedDate(next);
    buttonsRef.current.get(next)?.focus({ preventScroll: true });
    buttonsRef.current
      .get(next)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };

  const ActivityIcon = view === 'heatmap' ? CalendarDays : ChartLine;
  const displayedRange = view === 'heatmap' ? historyRange : range;

  return (
    <Card aria-busy={history.isFetching || studyDays.isFetching}>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <ActivityIcon
              className="h-4 w-4 text-muted-foreground"
              aria-hidden="true"
            />
            {view === 'heatmap' ? 'Activity heatmap' : 'Daily study time'}
          </CardTitle>
          <span className="shrink-0 text-xs text-muted-foreground">
            {formatDateWithOptions(displayedRange.startDate, 'MM/dd')}
            {displayedRange.dayCount > 1 &&
              `–${formatDateWithOptions(displayedRange.endDate, 'MM/dd')}`}
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">
            {view === 'heatmap'
              ? 'The date filter above doesn’t apply to this history.'
              : 'Follows the dashboard date filter.'}
          </p>
          <div
            className="flex gap-1 rounded-lg bg-muted p-1"
            role="group"
            aria-label="Activity chart view"
          >
            {(
              [
                { id: 'heatmap', label: 'Heatmap' },
                { id: 'line', label: 'Line graph' },
              ] as const
            ).map((option) => (
              <Button
                key={option.id}
                type="button"
                variant={view === option.id ? 'secondary' : 'ghost'}
                size="sm"
                className="h-7 px-2 text-xs"
                aria-pressed={view === option.id}
                onClick={() => handleViewChange(option.id)}
              >
                {option.label}
              </Button>
            ))}
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {history.error || studyDays.error ? (
          <DashboardPanelState
            error
            message="Could not load activity history."
            onRetry={() => {
              history.refetch();
              studyDays.refetch();
            }}
          />
        ) : loading ? (
          <DashboardPanelState loading message="Loading activity history…" />
        ) : view === 'line' ? (
          <DailyStudyTimeChart
            days={days.filter(
              (day) => day.date >= range.startDate && day.date <= range.endDate,
            )}
          />
        ) : (
          <TooltipProvider delayDuration={150}>
            <div
              ref={scrollRef}
              className={heatmapStyles.scroll}
              role="region"
              tabIndex={0}
              aria-label="Activity history. Scroll horizontally to explore all weeks."
            >
              <div className={heatmapStyles.canvas}>
                <div
                  className={heatmapStyles.months}
                  style={{
                    gridTemplateColumns: `repeat(${weekCount}, minmax(20px, 1fr))`,
                  }}
                  aria-hidden="true"
                >
                  {months.map((month, index) => (
                    <span
                      key={month.date}
                      style={{
                        gridColumn: `${month.column} / span ${(months[index + 1]?.column ?? weekCount + 1) - month.column}`,
                      }}
                    >
                      {formatDateWithOptions(month.date, 'MMM')}
                    </span>
                  ))}
                </div>
                <div className="flex gap-1">
                  <div className={heatmapStyles.weekdays} aria-hidden="true">
                    {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(
                      (label) => (
                        <span key={label} className="flex items-center">
                          {label}
                        </span>
                      ),
                    )}
                  </div>
                  <div
                    className={heatmapStyles.grid}
                    aria-label="Daily recorded activity intensity"
                  >
                    {Array.from({ length: padding }, (_, index) => (
                      <span
                        key={`padding-${index}`}
                        className="h-5 w-5 md:h-7 md:w-7"
                        aria-hidden="true"
                      />
                    ))}
                    {days.map((day) => {
                      const intensity = heatmapActivityIntensity(
                        day,
                        maxSeconds,
                      );
                      const description = heatmapActivityDescription(day);
                      const label = `${formatDateWithOptions(day.date, 'MMM d, yyyy')}: ${description}`;
                      return (
                        <Tooltip key={day.date}>
                          <TooltipTrigger asChild>
                            <button
                              type="button"
                              ref={(element) => {
                                if (element)
                                  buttonsRef.current.set(day.date, element);
                                else buttonsRef.current.delete(day.date);
                              }}
                              className={cn(
                                heatmapStyles.cell,
                                day.date === date && heatmapStyles.selected,
                              )}
                              style={{
                                backgroundColor: heatmapColor(intensity),
                              }}
                              data-activity-date={day.date}
                              aria-label={label}
                              aria-pressed={day.date === date}
                              tabIndex={day.date === date ? 0 : -1}
                              onClick={() => setSelectedDate(day.date)}
                              onKeyDown={(event) =>
                                handleCellKeyDown(event, day.date)
                              }
                            />
                          </TooltipTrigger>
                          <TooltipContent>{label}</TooltipContent>
                        </Tooltip>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
              <span>Color intensity is relative to your busiest day</span>
              <div
                className="flex items-center gap-1"
                aria-label={`Recorded study time from zero to ${formatStudyMinutes(maxSeconds)}`}
              >
                <span className="mr-1">0 min</span>
                {[0, 20, 43.3, 66.7, 90].map((intensity) => (
                  <span
                    key={intensity}
                    className="h-3 w-3 rounded-[3px]"
                    style={{ backgroundColor: heatmapColor(intensity) }}
                    aria-hidden="true"
                  />
                ))}
                <span className="ml-1">{formatStudyMinutes(maxSeconds)}</span>
              </div>
            </div>
            <p
              className="mt-4 border-t border-border/60 pt-3 text-xs leading-relaxed text-muted-foreground"
              role="status"
            >
              <span className="mr-3 font-medium text-foreground">
                {formatDateWithOptions(date, 'MMM d')}
              </span>
              {selected?.hasActivity
                ? `${heatmapActivityDescription(selected)}${selected.materialTypes.length ? ` · ${selected.materialTypes.map((type) => DASHBOARD_TYPE_LABELS[type]).join(' · ')}` : ''}`
                : 'No activity record available for this date.'}
            </p>
          </TooltipProvider>
        )}
      </CardContent>
    </Card>
  );
};
