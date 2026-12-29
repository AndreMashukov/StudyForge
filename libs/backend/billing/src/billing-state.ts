import {
  calculateRemainingOverageCapCents,
  DEFAULT_PAYG_MONTHLY_CAP_CENTS,
  DEFAULT_PRICE_PER_CREDIT_CENTS,
  isSubscriptionStatus,
  parseScheduledSubscriptionChange,
} from '@shared-types/billing';
import type {
  BillingStatus,
  IBillingConfig,
  IScheduledSubscriptionChange,
  IUsagePayAsYouGoSummary,
  IUserBillingState,
  SubscriptionStatus,
} from '@shared-types/billing';
import { getFirestore } from 'firebase-admin/firestore';
import type { IUsageBillingContext } from './usage-limits-logic';

const USERS_COLLECTION = 'users';
const BILLING_CONFIG_COLLECTION = 'billingConfig';
const BILLING_CONFIG_DOC_ID = 'global';
const BILLING_STATE_DOC_ID = 'current';

export function billingStateRef(userId: string) {
  return getFirestore()
    .collection(USERS_COLLECTION)
    .doc(userId)
    .collection('billing')
    .doc(BILLING_STATE_DOC_ID);
}

function billingConfigRef() {
  return getFirestore()
    .collection(BILLING_CONFIG_COLLECTION)
    .doc(BILLING_CONFIG_DOC_ID);
}

function parseBillingStatus(value: unknown): BillingStatus {
  if (
    value === 'none' ||
    value === 'payment_method_required' ||
    value === 'active' ||
    value === 'past_due' ||
    value === 'disabled'
  ) {
    return value;
  }
  return 'none';
}

export function parseOptionalNonEmptyString(
  value: unknown,
): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function parseStoredPricePerCreditCents(
  data: FirebaseFirestore.DocumentData | undefined,
): number | undefined {
  const record = data ?? {};
  return typeof record.pricePerCreditCents === 'number' &&
    record.pricePerCreditCents > 0
    ? record.pricePerCreditCents
    : undefined;
}

export function parseUserBillingState(
  data: FirebaseFirestore.DocumentData | undefined,
  options?: { defaultPricePerCreditCents?: number },
): IUserBillingState {
  const record = data ?? {};
  const storedPrice = parseStoredPricePerCreditCents(record);
  const subscriptionStatus = isSubscriptionStatus(record.subscriptionStatus)
    ? record.subscriptionStatus
    : 'none';
  const subscriptionCurrentPeriodEnd = parseOptionalNonEmptyString(
    record.subscriptionCurrentPeriodEnd,
  );
  const legacyCancellation: IScheduledSubscriptionChange | undefined =
    record.cancelAtPeriodEnd === true &&
    subscriptionCurrentPeriodEnd &&
    shouldAssignPaidPlan(subscriptionStatus)
      ? {
          kind: 'cancellation',
          effectiveAt: subscriptionCurrentPeriodEnd,
          destinationPlanName: 'Free',
        }
      : undefined;

  return {
    stripeCustomerId:
      typeof record.stripeCustomerId === 'string'
        ? record.stripeCustomerId
        : undefined,
    stripeSubscriptionId:
      typeof record.stripeSubscriptionId === 'string'
        ? record.stripeSubscriptionId
        : undefined,
    stripePriceId:
      typeof record.stripePriceId === 'string'
        ? record.stripePriceId
        : undefined,
    defaultPaymentMethodId:
      typeof record.defaultPaymentMethodId === 'string'
        ? record.defaultPaymentMethodId
        : undefined,
    payAsYouGoEnabled: record.payAsYouGoEnabled === true,
    monthlyCapCents:
      typeof record.monthlyCapCents === 'number' && record.monthlyCapCents > 0
        ? record.monthlyCapCents
        : DEFAULT_PAYG_MONTHLY_CAP_CENTS,
    pricePerCreditCents:
      storedPrice ??
      options?.defaultPricePerCreditCents ??
      DEFAULT_PRICE_PER_CREDIT_CENTS,
    billingStatus: parseBillingStatus(record.billingStatus),
    subscriptionStatus,
    subscriptionUsageLimitsSetupId:
      typeof record.subscriptionUsageLimitsSetupId === 'string'
        ? record.subscriptionUsageLimitsSetupId
        : undefined,
    subscriptionUserGroupId:
      typeof record.subscriptionUserGroupId === 'string'
        ? record.subscriptionUserGroupId
        : undefined,
    subscriptionCurrentPeriodEnd,
    cancelAtPeriodEnd: record.cancelAtPeriodEnd === true,
    scheduledSubscriptionChange:
      parseScheduledSubscriptionChange(record.scheduledSubscriptionChange) ??
      legacyCancellation,
    updatedAt:
      typeof record.updatedAt === 'string' ? record.updatedAt : undefined,
  };
}

export async function getBillingConfig(): Promise<IBillingConfig> {
  const snapshot = await billingConfigRef().get();
  const data = snapshot.data() ?? {};
  const pricePerCreditCents =
    typeof data.pricePerCreditCents === 'number' && data.pricePerCreditCents > 0
      ? data.pricePerCreditCents
      : DEFAULT_PRICE_PER_CREDIT_CENTS;

  return {
    pricePerCreditCents,
    updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : undefined,
  };
}

export async function getUserBillingState(
  userId: string,
): Promise<IUserBillingState> {
  const config = await getBillingConfig();
  const snapshot = await billingStateRef(userId).get();
  return parseUserBillingState(snapshot.data(), {
    defaultPricePerCreditCents: config.pricePerCreditCents,
  });
}

export function buildUsageBillingContext(
  billing: IUserBillingState,
  periodData: FirebaseFirestore.DocumentData,
): IUsageBillingContext {
  const overageAmountCents =
    typeof periodData.overageAmountCents === 'number'
      ? periodData.overageAmountCents
      : 0;
  const reservedOverageAmountCents =
    typeof periodData.reservedOverageAmountCents === 'number'
      ? periodData.reservedOverageAmountCents
      : 0;
  const cancellation = billing.scheduledSubscriptionChange;
  const cancellationTookEffect =
    cancellation?.kind === 'cancellation' &&
    Date.parse(cancellation.effectiveAt) <= Date.now();

  return {
    payAsYouGoEnabled:
      billing.payAsYouGoEnabled &&
      billing.billingStatus === 'active' &&
      !cancellationTookEffect,
    hasPaymentMethod: Boolean(billing.defaultPaymentMethodId),
    monthlyCapCents: billing.monthlyCapCents,
    pricePerCreditCents: billing.pricePerCreditCents,
    overageAmountCents,
    reservedOverageAmountCents,
  };
}

export function buildPayAsYouGoSummary(
  billing: IUserBillingState,
  periodData: FirebaseFirestore.DocumentData,
): IUsagePayAsYouGoSummary {
  const overageAmountCents =
    typeof periodData.overageAmountCents === 'number'
      ? periodData.overageAmountCents
      : 0;
  const reservedOverageAmountCents =
    typeof periodData.reservedOverageAmountCents === 'number'
      ? periodData.reservedOverageAmountCents
      : 0;
  const spentOverageCredits =
    typeof periodData.spentOverageCredits === 'number'
      ? periodData.spentOverageCredits
      : 0;
  const reservedOverageCredits =
    typeof periodData.reservedOverageCredits === 'number'
      ? periodData.reservedOverageCredits
      : 0;

  return {
    enabled: billing.payAsYouGoEnabled && billing.billingStatus === 'active',
    monthlyCapCents: billing.monthlyCapCents,
    remainingCapCents: calculateRemainingOverageCapCents({
      monthlyCapCents: billing.monthlyCapCents,
      overageAmountCents,
      reservedOverageAmountCents,
    }),
    spentOverageAmountCents: overageAmountCents,
    reservedOverageAmountCents,
    spentOverageCredits,
    reservedOverageCredits,
    pricePerCreditCents: billing.pricePerCreditCents,
    billingStatus: billing.billingStatus,
    hasPaymentMethod: Boolean(billing.defaultPaymentMethodId),
  };
}

export function shouldAssignPaidPlan(status: SubscriptionStatus): boolean {
  return status === 'active' || status === 'trialing' || status === 'past_due';
}
