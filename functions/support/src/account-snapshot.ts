interface ISnapshotDocument {
  exists: boolean;
  data(): Record<string, unknown> | undefined;
}

interface ISnapshotDocumentReference {
  collection(name: string): ISnapshotCollection;
  get(): Promise<ISnapshotDocument>;
}

interface ISnapshotCollection {
  doc(id: string): ISnapshotDocumentReference;
}

interface ISnapshotStore {
  collection(name: string): ISnapshotCollection;
}

export interface IAccountSnapshotEvent extends Record<string, unknown> {
  v: 1;
  event_type: 'account.snapshot.updated';
  user_id: string;
  updated_at: string;
  period_key: string;
  subscription_status: string;
  billing_status: string;
  usage_limits_setup_id: string;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  pay_as_you_go_enabled: boolean;
  included_credits: number;
  spent_credits: number;
}

interface IAccountSnapshotRead {
  payload: IAccountSnapshotEvent;
  hasBillingDocument: boolean;
  hasUsageDocument: boolean;
}

function asInt(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.trunc(value)
    : 0;
}

export function stringField(
  data: Record<string, unknown> | undefined,
  key: string,
): string {
  const value = data?.[key];
  return typeof value === 'string' ? value : '';
}

export async function readAccountSnapshot(
  db: ISnapshotStore,
  userId: string,
  now: Date,
  periodKey: string,
): Promise<IAccountSnapshotRead | null> {
  const userRef = db.collection('users').doc(userId);
  const userSnap = await userRef.get();
  if (!userSnap.exists) {
    return null;
  }
  const billingSnap = await userRef.collection('billing').doc('current').get();
  const billing = billingSnap.data() ?? {};
  const groupId = stringField(userSnap.data(), 'userGroupId');
  let setupId = stringField(billing, 'subscriptionUsageLimitsSetupId');
  if (!setupId && groupId) {
    const groupSnap = await db.collection('userGroups').doc(groupId).get();
    setupId = stringField(groupSnap.data(), 'usageLimitsSetupId');
  }
  let includedCredits = 0;
  if (setupId) {
    const setupSnap = await db
      .collection('usageLimitsSetups')
      .doc(setupId)
      .get();
    includedCredits = asInt(setupSnap.data()?.monthlyCreditAllowance);
  }
  const usageSnap = await userRef
    .collection('usagePeriods')
    .doc(periodKey)
    .get();
  return {
    hasBillingDocument: billingSnap.exists,
    hasUsageDocument: usageSnap.exists,
    payload: {
      v: 1,
      event_type: 'account.snapshot.updated',
      user_id: userId,
      updated_at: now.toISOString(),
      period_key: periodKey,
      subscription_status: stringField(billing, 'subscriptionStatus'),
      billing_status: stringField(billing, 'billingStatus'),
      usage_limits_setup_id: setupId,
      current_period_end:
        stringField(billing, 'subscriptionCurrentPeriodEnd') || null,
      cancel_at_period_end: billing.cancelAtPeriodEnd === true,
      pay_as_you_go_enabled: billing.payAsYouGoEnabled === true,
      included_credits: includedCredits,
      spent_credits: asInt(usageSnap.data()?.spentCredits),
    },
  };
}
