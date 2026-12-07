import { describe, expect, it } from 'vitest';
import type { SupportMessage } from './supportFirestore';
import {
  countUnreadReplies,
  EMPTY_SUPPORT_READS,
  formatUnreadBadge,
  lastSeenMs,
  latestMessageIso,
  nextSeenIso,
  sumUnread,
  type SupportReads,
} from './supportUnread';

function message(
  id: string,
  authorType: string,
  createdAt: string | null,
): SupportMessage {
  return { id, authorType, body: id, createdAt };
}

const T = (minutes: number) =>
  new Date(Date.UTC(2026, 11, 7, 10, minutes)).toISOString();

describe('countUnreadReplies', () => {
  const messages = [
    message('a', 'user', T(0)),
    message('b', 'staff', T(5)),
    message('c', 'system', T(8)),
    message('d', 'user', T(9)),
    message('e', 'staff', T(12)),
  ];

  it('counts staff and system messages newer than the last seen time', () => {
    expect(countUnreadReplies(messages, Date.parse(T(6)))).toBe(2);
  });

  it('never counts the user’s own messages', () => {
    expect(countUnreadReplies(messages, Date.parse(T(-1)))).toBe(3);
  });

  it('counts nothing once everything has been seen', () => {
    expect(countUnreadReplies(messages, Date.parse(T(12)))).toBe(0);
  });

  it('ignores messages with no readable time', () => {
    expect(
      countUnreadReplies(
        [message('x', 'staff', null), message('y', 'staff', 'garbage')],
        0,
      ),
    ).toBe(0);
  });

  it('reads times with an offset and microseconds', () => {
    const seen = Date.parse('2026-12-07T10:00:00Z');
    expect(
      countUnreadReplies(
        [message('p', 'staff', '2026-12-07T10:00:01.123456+00:00')],
        seen,
      ),
    ).toBe(1);
  });
});

describe('lastSeenMs', () => {
  const reads: SupportReads = {
    baselineAt: T(10),
    tickets: { t1: T(20), t2: T(5) },
    asks: { a1: T(30) },
  };

  it('uses the item’s own mark when it is after the baseline', () => {
    expect(lastSeenMs(reads, 'tickets', 't1')).toBe(Date.parse(T(20)));
    expect(lastSeenMs(reads, 'asks', 'a1')).toBe(Date.parse(T(30)));
  });

  it('never goes behind the baseline', () => {
    expect(lastSeenMs(reads, 'tickets', 't2')).toBe(Date.parse(T(10)));
    expect(lastSeenMs(reads, 'tickets', 'unknown')).toBe(Date.parse(T(10)));
  });

  it('is zero with no marks and no baseline', () => {
    expect(lastSeenMs(EMPTY_SUPPORT_READS, 'tickets', 't1')).toBe(0);
  });
});

describe('nextSeenIso', () => {
  const reads: SupportReads = {
    baselineAt: T(0),
    tickets: { t1: T(5) },
    asks: {},
  };

  it('returns the latest message time when it is newer than what was seen', () => {
    const messages = [message('a', 'staff', T(3)), message('b', 'staff', T(9))];
    expect(nextSeenIso(reads, 'tickets', 't1', messages)).toBe(T(9));
  });

  it('returns null when it is already recorded, so nothing is rewritten', () => {
    expect(
      nextSeenIso(reads, 'tickets', 't1', [message('a', 'staff', T(5))]),
    ).toBeNull();
  });

  it('returns null with no messages', () => {
    expect(nextSeenIso(reads, 'tickets', 't1', [])).toBeNull();
  });
});

describe('latestMessageIso', () => {
  it('finds the newest time regardless of order', () => {
    expect(
      latestMessageIso([
        message('a', 'staff', T(9)),
        message('b', 'user', T(2)),
      ]),
    ).toBe(T(9));
  });
});

describe('sumUnread and formatUnreadBadge', () => {
  it('adds counts', () => {
    expect(sumUnread({ a: 2, b: 0, c: 3 })).toBe(5);
    expect(sumUnread({})).toBe(0);
  });

  it('hides zero and caps large counts', () => {
    expect(formatUnreadBadge(0)).toBe('');
    expect(formatUnreadBadge(7)).toBe('7');
    expect(formatUnreadBadge(100)).toBe('99+');
  });
});
