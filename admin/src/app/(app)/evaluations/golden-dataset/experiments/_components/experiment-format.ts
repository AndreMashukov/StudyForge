import type { IExperimentScore } from '@shared-types/artifact-experiments';

const average = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const signed = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 1,
  signDisplay: 'exceptZero',
});

type ScoreRange = IExperimentScore['foundRange'];

/** An average over the runs, so it can have a decimal. */
export function formatAverage(value: number): string {
  return average.format(value);
}

export function formatDifference(value: number): string {
  return signed.format(value);
}

export function formatRange(range: ScoreRange): string | undefined {
  if (!range) return undefined;
  return range.low === range.high
    ? `${range.low} in every run`
    : `${range.low}–${range.high} per run`;
}

export function formatDate(iso: string): string {
  return `${iso.slice(0, 16).replace('T', ' ')} UTC`;
}

function overlaps(a: ScoreRange, b: ScoreRange): boolean {
  return Boolean(a && b && a.low <= b.high && b.low <= a.high);
}

/** Whether the scores differ by more than the runs of one reviewer do. */
export function describeDifference(
  score: IExperimentScore,
  baseline: IExperimentScore,
): string {
  if (
    !score.foundRange ||
    !score.falseAlarmsRange ||
    !baseline.foundRange ||
    !baseline.falseAlarmsRange
  )
    return 'Without two complete runs on both sides, there is no telling whether a difference is chance.';
  const found = overlaps(score.foundRange, baseline.foundRange);
  const falseAlarms = overlaps(
    score.falseAlarmsRange,
    baseline.falseAlarmsRange,
  );
  if (found && falseAlarms)
    return 'The ranges overlap for both scores, so the differences may be chance.';
  if (found)
    return 'The ranges overlap for the problems found, so that difference may be chance. The false alarms differ by more than the runs do.';
  if (falseAlarms)
    return 'The ranges overlap for the false alarms, so that difference may be chance. The problems found differ by more than the runs do.';
  return 'The ranges do not overlap, so both scores differ by more than the runs do.';
}
