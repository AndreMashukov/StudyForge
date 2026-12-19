import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getFirestore } = vi.hoisted(() => ({ getFirestore: vi.fn() }));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {},
  getFirestore,
}));

import {
  parseFeaturePolicies,
  reserveUserStorageBytes,
} from './usage-limits-service';

it('keeps spoken answers off until a plan has a policy for them', () => {
  const policies = parseFeaturePolicies({});
  expect(policies?.scratchPadTranscription).toEqual({
    enabled: false,
    creditCost: 0,
  });
  // Other kinds stay on, as they always have.
  expect(policies?.quiz.enabled).toBe(true);

  expect(
    parseFeaturePolicies({
      scratchPadTranscription: { enabled: true, creditCost: 0 },
    })?.scratchPadTranscription.enabled,
  ).toBe(true);
});

describe('reserveUserStorageBytes', () => {
  const docs = new Map<string, Record<string, unknown>>();

  function ref(path: string) {
    return {
      path,
      id: path.split('/').pop(),
      collection: (name: string) => ref(`${path}/${name}`),
      doc: (id: string) => ref(`${path}/${id}`),
      get: async () => ({
        id: path.split('/').pop(),
        exists: docs.has(path),
        data: () => docs.get(path),
      }),
    };
  }

  function storedBytes(): unknown[] {
    return [...docs.values()].flatMap((data) =>
      'usedBytes' in data ? [data.usedBytes] : [],
    );
  }

  beforeEach(() => {
    docs.clear();
    docs.set('users/learner', { userGroupId: 'group' });
    docs.set('userGroups/group', { usageLimitsSetupId: 'plan' });
    getFirestore.mockReturnValue({
      collection: (name: string) => ref(name),
      runTransaction: (work: (transaction: unknown) => Promise<void>) =>
        work({
          get: (target: ReturnType<typeof ref>) => target.get(),
          set: (
            target: ReturnType<typeof ref>,
            data: Record<string, unknown>,
          ) => docs.set(target.path, { ...docs.get(target.path), ...data }),
        }),
    });
  });

  it('holds storage up to the plan limit and refuses more', async () => {
    docs.set('usageLimitsSetups/plan', {
      name: 'Pro',
      monthlyCreditAllowance: 10,
      storageLimitBytes: 1_000,
      featurePolicies: {},
    });

    await reserveUserStorageBytes('learner', 600);
    expect(storedBytes()).toEqual([600]);

    await expect(reserveUserStorageBytes('learner', 500)).rejects.toMatchObject(
      { name: 'UsageLimitError' },
    );
    expect(storedBytes()).toEqual([600]);
  });

  it('uses the preset limit for a plan saved without one', async () => {
    docs.set('usageLimitsSetups/plan', {
      name: 'Free',
      monthlyCreditAllowance: 10,
      featurePolicies: {},
    });

    await reserveUserStorageBytes('learner', 100 * 1024 * 1024);
    await expect(reserveUserStorageBytes('learner', 1)).rejects.toMatchObject({
      name: 'UsageLimitError',
    });
  });

  it('refuses a plan whose limits are invalid', async () => {
    docs.set('usageLimitsSetups/plan', { name: '', featurePolicies: {} });
    await expect(reserveUserStorageBytes('learner', 1)).rejects.toMatchObject({
      code: 'USAGE_LIMITS_SETUP_NOT_FOUND',
    });
  });
});
