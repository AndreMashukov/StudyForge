import { describe, expect, it } from 'vitest';
import type { IExperimentScore } from '@shared-types/artifact-experiments';
import {
  describeDifference,
  formatDifference,
  formatRange,
} from './experiment-format';

const score = (
  found?: [number, number],
  falseAlarms?: [number, number],
): IExperimentScore => ({
  labeled: 28,
  found: 0,
  fine: 77,
  falseAlarms: 0,
  unclear: 0,
  foundRange: found && { low: found[0], high: found[1] },
  falseAlarmsRange: falseAlarms && {
    low: falseAlarms[0],
    high: falseAlarms[1],
  },
});

describe('describeDifference', () => {
  it('says which difference may be chance', () => {
    const baseline = score([15, 19], [3, 6]);
    const describe = (other: IExperimentScore) =>
      describeDifference(other, baseline);
    expect(describe(score([19, 22], [6, 9]))).toContain('both scores, so');
    expect(describe(score([16, 18], [7, 9]))).toContain('for the problems');
    expect(describe(score([20, 22], [2, 3]))).toContain('for the false alarms');
    expect(describe(score([20, 22], [0, 2]))).toContain('do not overlap');
    expect(describe(score())).toContain('no telling');
  });
});

it('formats scores', () => {
  expect(formatDifference(1.44)).toBe('+1.4');
  expect(formatDifference(0.01)).toBe('0');
  expect(formatRange({ low: 3, high: 3 })).toBe('3 in every run');
  expect(formatRange({ low: 3, high: 6 })).toBe('3–6 per run');
});
