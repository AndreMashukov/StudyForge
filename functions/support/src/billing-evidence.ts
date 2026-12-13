import { roundInvoiceAmountCents } from '@shared-types/billing';
import type {
  ISupportBillingEvidence,
  ISupportBillingPeriod,
  ISupportConfirmedUpgrade,
} from '@shared-types/support-billing';
import {
  buildUsagePeriodKey,
  calculateRemainingCredits,
} from '@shared-types/usage-limits';
import type { Firestore, Transaction } from 'firebase-admin/firestore';
import { stringField } from './account-snapshot';

function creditCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

function recordedUpgrade(value: unknown): ISupportConfirmedUpgrade | null {
  if (!value || typeof value !== 'object') return null;
  if (!('from_plan' in value) || typeof value.from_plan !== 'string')
    return null;
  if (!('to_plan' in value) || typeof value.to_plan !== 'string') return null;
  if (!('effective_at' in value) || typeof value.effective_at !== 'string')
    return null;
  if (
    !('pre_upgrade_overage_credits' in value) ||
    !('pre_upgrade_overage_cents' in value)
  )
    return null;
  const credits = creditCount(value.pre_upgrade_overage_credits);
  const cents = creditCount(value.pre_upgrade_overage_cents);
  if (credits === null || cents === null) return null;
  return {
    from_plan: value.from_plan,
    to_plan: value.to_plan,
    effective_at: value.effective_at,
    pre_upgrade_overage_credits: credits,
    pre_upgrade_overage_cents: cents,
  };
}

function collectionStatus(
  accrued: number,
  collected: number,
  pending: unknown,
): ISupportBillingPeriod['collection_status'] {
  if (pending && typeof pending === 'object' && 'id' in pending)
    return 'in_progress';
  if (accrued === 0 && collected === 0) return 'none';
  return collected >= accrued ? 'collected' : 'outstanding';
}

function periodEvidence(
  periodKey: string,
  data: FirebaseFirestore.DocumentData,
  currentAllowance?: number | null,
): ISupportBillingPeriod {
  const spent = creditCount(data.spentCredits) ?? 0;
  const accrued =
    typeof data.overageAmountCents === 'number'
      ? roundInvoiceAmountCents(data.overageAmountCents)
      : 0;
  const collected = creditCount(data.invoicedOverageAmountCents) ?? 0;
  return {
    period_key: periodKey,
    included_allowance:
      currentAllowance === undefined
        ? creditCount(data.allowance)
        : currentAllowance,
    included_credits_used: spent,
    included_credits_remaining:
      typeof currentAllowance === 'number'
        ? calculateRemainingCredits({
            allowance: currentAllowance,
            spentCredits: spent,
            reservedCredits: creditCount(data.reservedCredits) ?? 0,
          })
        : null,
    overage_credits: creditCount(data.spentOverageCredits) ?? 0,
    accrued_cents: accrued,
    collected_cents: collected,
    collection_status: collectionStatus(
      accrued,
      collected,
      data.pendingOverageInvoice,
    ),
    upgrade:
      data.hasMultipleConfirmedUpgrades === true
        ? null
        : recordedUpgrade(data.lastConfirmedUpgrade),
  };
}

async function readLiveAllowance(
  db: Firestore,
  transaction: Transaction,
  groupId: string,
): Promise<number | null> {
  if (!groupId) return null;
  const group = await transaction.get(db.collection('userGroups').doc(groupId));
  const setupId = stringField(group.data(), 'usageLimitsSetupId');
  if (!setupId) return null;
  const setup = await transaction.get(
    db.collection('usageLimitsSetups').doc(setupId),
  );
  return creditCount(setup.get('monthlyCreditAllowance'));
}

export function unavailableBillingEvidence(now: Date): ISupportBillingEvidence {
  return {
    v: 1,
    status: 'unavailable',
    as_of: now.toISOString(),
    current_period_key: buildUsagePeriodKey(now),
    periods: [],
  };
}

export async function readBillingEvidence(
  db: Firestore,
  userId: string,
  now: Date,
): Promise<ISupportBillingEvidence> {
  const unavailable = unavailableBillingEvidence(now);
  const currentKey = unavailable.current_period_key;
  const previousKey = buildUsagePeriodKey(
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)),
  );
  const userRef = db.collection('users').doc(userId);
  return db.runTransaction(async (transaction) => {
    const user = await transaction.get(userRef);
    if (!user.exists) return unavailable;
    const periodsRef = userRef.collection('usagePeriods');
    const [current, previous, allowance] = await Promise.all([
      transaction.get(periodsRef.doc(currentKey)),
      transaction.get(periodsRef.doc(previousKey)),
      readLiveAllowance(
        db,
        transaction,
        stringField(user.data(), 'userGroupId'),
      ),
    ]);
    const periods = [];
    if (current.exists || allowance !== null) {
      periods.push(periodEvidence(currentKey, current.data() ?? {}, allowance));
    }
    if (previous.exists) {
      periods.push(periodEvidence(previousKey, previous.data() ?? {}));
    }
    return { ...unavailable, status: 'available', periods };
  });
}
