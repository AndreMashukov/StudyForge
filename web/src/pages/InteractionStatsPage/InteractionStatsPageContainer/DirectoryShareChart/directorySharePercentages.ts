import type { IPieChartDatum } from '../../types/IInteractionStatsPage';

export type IDirectorySharePercentage<
  T extends IPieChartDatum = IPieChartDatum,
> = T & {
  percentage: number;
  percentageLabel: string;
};

export function directorySharePercentages<T extends IPieChartDatum>(
  data: T[],
): IDirectorySharePercentage<T>[] {
  const positive = data.filter(
    (row) => Number.isFinite(row.value) && row.value > 0,
  );
  const total = positive.reduce((sum, row) => sum + row.value, 0);
  if (!Number.isFinite(total) || total <= 0) return [];
  return positive.map((row) => {
    const percentage = (row.value / total) * 100;
    return {
      ...row,
      percentage,
      percentageLabel: percentage < 1 ? '<1%' : `${Math.round(percentage)}%`,
    };
  });
}
