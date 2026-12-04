import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildUsagePeriodKey } from '@shared-types';
import { accountSnapshotPayload } from './support-cdc';

const readPaths: string[] = [];
let usageReadTime: Date | undefined;

function docRef(path: string) {
  return {
    collection: (name: string) => collectionRef(`${path}/${name}`),
    get: async () => {
      readPaths.push(path);
      if (path.includes('/usagePeriods/') && usageReadTime) {
        vi.setSystemTime(usageReadTime);
      }
      return {
        exists: true,
        data: () =>
          path.includes('/usagePeriods/') ? { spentCredits: 12 } : {},
      };
    },
  };
}

function collectionRef(path: string) {
  return { doc: (id: string) => docRef(`${path}/${id}`) };
}

vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({
    collection: (name: string) => collectionRef(name),
  }),
}));

describe('accountSnapshotPayload', () => {
  afterEach(() => {
    vi.useRealTimers();
    readPaths.length = 0;
    usageReadTime = undefined;
  });

  it('stamps the usage period that spent credits were read from', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-30T23:59:59.000Z'));

    const payload = await accountSnapshotPayload('u1');
    const periodKey = buildUsagePeriodKey(new Date());

    expect(payload).toMatchObject({
      period_key: periodKey,
      updated_at: '2026-11-30T23:59:59.000Z',
      spent_credits: 12,
    });
    expect(readPaths).toContain(`users/u1/usagePeriods/${periodKey}`);
  });

  it('keeps the period and timestamp consistent when the usage read crosses rollover', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-31T23:59:59.999Z'));
    usageReadTime = new Date('2027-01-01T00:00:00.001Z');

    const payload = await accountSnapshotPayload('u1');

    expect(payload).toMatchObject({
      period_key: '2026-12',
      updated_at: '2026-12-31T23:59:59.999Z',
    });
    expect(readPaths).toContain('users/u1/usagePeriods/2026-12');
    expect(readPaths).not.toContain('users/u1/usagePeriods/2027-01');
  });
});
