import { getFirestore } from 'firebase-admin/firestore';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getPubSubOrigin,
  parseBackfillArgs,
  runAccountSnapshotBackfill,
} from '../backfill-support-account-snapshots';

const { getFirestoreMock } = vi.hoisted(() => ({ getFirestoreMock: vi.fn() }));

vi.mock('firebase-admin/firestore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('firebase-admin/firestore')>()),
  getFirestore: getFirestoreMock,
}));

function mockFirestore(
  records: Record<string, Record<string, unknown>>,
  unreadable: string[] = [],
) {
  function document(path: string) {
    return {
      path,
      collection: (name: string) => ({
        doc: (id: string) => document(`${path}/${name}/${id}`),
      }),
      get: async () => {
        if (unreadable.includes(path)) {
          throw new Error('Read failed');
        }
        return { exists: path in records, data: () => records[path] };
      },
    };
  }

  const users = Object.keys(records)
    .filter((path) => /^users\/[^/]+$/.test(path))
    .sort()
    .map((path) => ({ id: path.slice('users/'.length), ref: document(path) }));

  function query(pageSize: number, cursor = '') {
    return {
      startAfter: (id: string) => query(pageSize, id),
      get: async () => {
        const docs = users.filter(({ id }) => id > cursor).slice(0, pageSize);
        return { docs, size: docs.length };
      },
    };
  }

  const db = {
    collection: (name: string) => ({
      doc: (id: string) => document(`${name}/${id}`),
      orderBy: () => ({ select: () => ({ limit: query }) }),
    }),
    getAll: vi.fn(async (...refs: ReturnType<typeof document>[]) =>
      refs.map(({ path }) => ({ exists: path in records })),
    ),
  };
  getFirestoreMock.mockReturnValue(db);
  return db;
}

beforeEach(() => getFirestoreMock.mockReset());

describe('backfill command', () => {
  it('defaults to a bulk dry run and accepts an explicit repair target', () => {
    expect(parseBackfillArgs([])).toEqual({ write: false, emulator: false });
    expect(
      parseBackfillArgs(['--emulator', '--write', '--user-id=user-1']),
    ).toEqual({
      write: true,
      emulator: true,
      userId: 'user-1',
    });
    for (const args of [
      ['--writ'],
      ['--user-id='],
      ['--user-id=a/b'],
      ['--user-id=a', '--user-id=b'],
    ]) {
      expect(() => parseBackfillArgs(args)).toThrow();
    }
  });

  it('requires both emulators for local writes and selects the matching endpoint', () => {
    expect(getPubSubOrigin()).toBe('https://pubsub.googleapis.com');
    expect(getPubSubOrigin('localhost:8080', 'localhost:8085')).toBe(
      'http://localhost:8085',
    );
    expect(() => getPubSubOrigin('localhost:8080')).toThrow(
      'PUBSUB_EMULATOR_HOST',
    );
    expect(() => getPubSubOrigin(undefined, 'localhost:8085')).toThrow(
      'FIRESTORE_EMULATOR_HOST',
    );
    expect(() =>
      getPubSubOrigin('localhost:8080', 'https://localhost:8085'),
    ).toThrow();
  });
});

describe('account snapshot backfill', () => {
  it('scans by page and reads only users with billing documents in bulk dry runs', async () => {
    const users = Object.fromEntries(
      Array.from({ length: 501 }, (_, index) => [
        `users/user-${String(index).padStart(3, '0')}`,
        {},
      ]),
    );
    const db = mockFirestore({
      ...users,
      'users/user-000/billing/current': {},
      'users/user-500/billing/current': {},
    });

    const result = await runAccountSnapshotBackfill(getFirestore());

    expect(db.getAll.mock.calls.map((refs) => refs.length)).toEqual([500, 1]);
    expect(result).toEqual({
      summary: {
        scanned: 501,
        withBillingDocument: 2,
        eligible: 2,
        withCurrentUsageDocument: 0,
        published: 0,
        readErrors: 0,
        publishErrors: 0,
      },
    });
  });

  it('allows a targeted repair without billing and reads the current usage period', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-07T12:00:00Z') });
    try {
      const db = mockFirestore({
        'users/target': { userGroupId: 'free' },
        'users/target/usagePeriods/2026-12': { spentCredits: 15 },
        'userGroups/free': { usageLimitsSetupId: 'free' },
        'usageLimitsSetups/free': { monthlyCreditAllowance: 100 },
      });
      const publish = vi.fn().mockResolvedValue(undefined);

      const result = await runAccountSnapshotBackfill(
        getFirestore(),
        'target',
        publish,
      );

      expect(db.getAll).not.toHaveBeenCalled();
      expect(result.summary).toMatchObject({
        scanned: 1,
        eligible: 1,
        withBillingDocument: 0,
        withCurrentUsageDocument: 1,
        published: 1,
      });
      expect(publish).toHaveBeenCalledWith(
        expect.objectContaining({
          user_id: 'target',
          period_key: '2026-12',
          updated_at: '2026-12-07T12:00:00.000Z',
          included_credits: 100,
          spent_credits: 15,
        }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('counts read and publish errors and still publishes later eligible users', async () => {
    mockFirestore(
      {
        'users/a': {},
        'users/a/billing/current': {},
        'users/b': {},
        'users/b/billing/current': {},
        'users/c': {},
        'users/c/billing/current': {},
        'users/d': {},
      },
      ['users/a'],
    );
    const publish = vi
      .fn()
      .mockRejectedValueOnce(new Error('Publish failed'))
      .mockResolvedValue(undefined);

    const result = await runAccountSnapshotBackfill(
      getFirestore(),
      undefined,
      publish,
    );

    expect(result.summary).toMatchObject({
      scanned: 4,
      eligible: 2,
      published: 1,
      readErrors: 1,
      publishErrors: 1,
    });
    expect(publish).toHaveBeenCalledTimes(2);
    expect(publish).toHaveBeenLastCalledWith(
      expect.objectContaining({ user_id: 'c' }),
    );
  });
});
