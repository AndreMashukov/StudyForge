import { describe, expect, it, vi } from 'vitest';
import {
  getCallableErrorMessage,
  getNarrationRetryMessage,
  LIMIT_MESSAGE,
} from './studyforgeApi';

vi.mock('../firebase', () => ({}));
vi.mock('./directoryTreeFirestore', () => ({}));

describe('getNarrationRetryMessage', () => {
  it.each([
    [1, '1 second'],
    [8, '8 seconds'],
    [60, '1 minute'],
    [61, '2 minutes'],
  ])('uses the server-provided retry delay of %s seconds', (seconds, wait) => {
    expect(
      getNarrationRetryMessage({
        code: 'functions/resource-exhausted',
        details: { retryAfterSeconds: seconds },
      }),
    ).toBe(`Wait ${wait} before starting another narration.`);
  });

  it('preserves the plan-limit message for a billing rejection', () => {
    const error = {
      code: 'functions/resource-exhausted',
      details: { code: 'OVERAGE_CAP_EXCEEDED' },
    };
    expect(getNarrationRetryMessage(error)).toBeNull();
    expect(getCallableErrorMessage(error)).toBe(LIMIT_MESSAGE);
  });

  it('ignores a retry delay on a different callable error', () => {
    expect(
      getNarrationRetryMessage({
        code: 'functions/unavailable',
        details: { retryAfterSeconds: 8 },
      }),
    ).toBeNull();
  });

  it.each([0, -1, NaN, Infinity, '8'])(
    'ignores an invalid retry delay of %s',
    (retryAfterSeconds) => {
      expect(
        getNarrationRetryMessage({
          code: 'functions/resource-exhausted',
          details: { retryAfterSeconds },
        }),
      ).toBeNull();
    },
  );
});
