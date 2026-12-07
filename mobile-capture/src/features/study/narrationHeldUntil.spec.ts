import { describe, expect, it } from 'vitest';
import { narrationHeldUntil } from './narrationHeldUntil';

const hold = { startedAtMs: 1_000_000, startPositionMs: 10_000, rate: 1 };

describe('narrationHeldUntil', () => {
  it('uses the audio progress when the app woke up late', () => {
    // audio ended after 5 min of listening, JS noticed 20 min later
    expect(narrationHeldUntil(hold, 310_000, 1_000_000 + 20 * 60_000)).toBe(
      1_000_000 + 300_000,
    );
  });

  it('never ends after now', () => {
    expect(narrationHeldUntil(hold, 10_000 + 600_000, 1_000_000 + 60_000)).toBe(
      1_060_000,
    );
  });

  it('scales by the playback rate', () => {
    expect(
      narrationHeldUntil({ ...hold, rate: 2 }, 130_000, 1_000_000 + 600_000),
    ).toBe(1_000_000 + 60_000);
  });

  it('counts nothing when the position went backwards', () => {
    expect(narrationHeldUntil(hold, 0, 2_000_000)).toBe(1_000_000);
  });
});
