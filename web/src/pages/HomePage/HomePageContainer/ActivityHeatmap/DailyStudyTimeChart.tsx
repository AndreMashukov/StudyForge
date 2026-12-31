import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatDateWithOptions } from '../../../../utils/dateUtils';
import type { IActivityHeatmapDay } from '../../types/IDashboard';
import {
  formatStudyMinutes,
  maxDailyStudySeconds,
} from '../../utils/dashboardUtils';

interface IDailyStudyTimeChart {
  days: IActivityHeatmapDay[];
}

export const DailyStudyTimeChart = ({ days }: IDailyStudyTimeChart) => {
  const maxSeconds = maxDailyStudySeconds(days);
  const tickStep = Math.max(1, Math.ceil((days.length - 1) / 6));
  const dateTicks = days
    .filter((_, index) => index % tickStep === 0 || index === days.length - 1)
    .map((day) => day.date);

  return (
    <section aria-label="Daily study time">
      <div className="h-56 w-full min-w-0 sm:h-64">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart
            data={days}
            margin={{ top: 8, right: 12, bottom: 4, left: 0 }}
            accessibilityLayer
          >
            <CartesianGrid
              vertical={false}
              stroke="rgb(var(--border))"
              strokeDasharray="3 3"
            />
            <XAxis
              dataKey="date"
              ticks={dateTicks}
              interval="preserveStartEnd"
              tickFormatter={(date: string) =>
                formatDateWithOptions(date, 'MMM d')
              }
              axisLine={false}
              tickLine={false}
              tickMargin={8}
              minTickGap={12}
              tick={{ fill: 'rgb(var(--muted-foreground))', fontSize: 12 }}
            />
            <YAxis
              domain={[0, maxSeconds > 0 ? 'auto' : 60]}
              allowDecimals={false}
              width={76}
              tickFormatter={(seconds: number) =>
                seconds < 60 ? `${seconds}s` : formatStudyMinutes(seconds)
              }
              axisLine={false}
              tickLine={false}
              tick={{ fill: 'rgb(var(--muted-foreground))', fontSize: 12 }}
            />
            <Tooltip
              labelFormatter={(date) =>
                formatDateWithOptions(String(date), 'MMM d, yyyy')
              }
              formatter={(seconds) => [
                formatStudyMinutes(Number(seconds)),
                'Study time',
              ]}
              contentStyle={{
                backgroundColor: 'rgb(var(--card))',
                borderColor: 'rgb(var(--border))',
                borderRadius: 8,
                fontSize: 12,
              }}
              labelStyle={{ color: 'rgb(var(--muted-foreground))' }}
              itemStyle={{ color: 'rgb(var(--foreground))' }}
              cursor={{ stroke: 'rgb(var(--border))' }}
            />
            <Line
              type="linear"
              dataKey="recordedSeconds"
              name="Study time"
              stroke="rgb(var(--primary))"
              strokeWidth={2}
              dot={days.length === 1 ? { r: 5 } : false}
              activeDot={{ r: 4 }}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
};
