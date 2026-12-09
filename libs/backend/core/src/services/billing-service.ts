import { randomUUID } from 'node:crypto';
import {
  buildUsagePeriodKey,
  calculateRemainingOverageCapCents,
  DEFAULT_PAYG_MONTHLY_CAP_CENTS,
  DEFAULT_PRICE_PER_CREDIT_CENTS,
  isSubscriptionStatus,
  parseScheduledSubscriptionChange,
  roundInvoiceAmountCents,
  type BillingStatus,
  type IBillingConfig,
  type ICreateBillingPortalSessionRequest,
  type ICreateBillingPortalSessionResponse,
  type IScheduledSubscriptionChange,
  type ISubscriptionPlanSummary,
  type IUpdatePayAsYouGoSettingsRequest,
  type IUsagePayAsYouGoSummary,
  type IUserBillingState,
  type SubscriptionStatus,
} from '@shared-types';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';
import Stripe from 'stripe';
import {
  buildDowngradeScheduleUpdate,
  DOWNGRADE_OPERATION_KEY,
  futureSchedulePhase,
  getManagedPortalConfiguration,
  isHostedDowngradeVerified,
  isStudyForgeDowngradeSchedule,
  scheduledCancellationAt,
  stripeObjectId,
} from './stripe-subscription-portal';
import type { IUsageBillingContext } from './usage-limits-logic';

const USERS_COLLECTION = 'users';
const BILLING_CONFIG_COLLECTION = 'billingConfig';
const BILLING_CONFIG_DOC_ID = 'global';
const BILLING_STATE_DOC_ID = 'current';
const USAGE_LIMITS_SETUPS_COLLECTION = 'usageLimitsSetups';
const USER_GROUPS_COLLECTION = 'userGroups';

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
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

function parseOptionalPositiveInteger(value: unknown): number | undefined {
  return typeof value === 'number' &&
    Number.isFinite(value) &&
    Number.isSafeInteger(value) &&
    value >= 0
    ? value
    : undefined;
}

function parseOptionalNonEmptyString(value: unknown): string | undefined {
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

interface IBillingStateWrite {
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
  defaultPaymentMethodId?: string;
  payAsYouGoEnabled?: boolean;
  monthlyCapCents?: number;
  pricePerCreditCents?: number;
  billingStatus?: BillingStatus;
  subscriptionStatus?: SubscriptionStatus;
  cancelAtPeriodEnd?: boolean;
}

function isActiveStripeCustomer(
  customer: Stripe.Customer | Stripe.DeletedCustomer,
): customer is Stripe.Customer {
  return !customer.deleted;
}

function buildBillingStateWrite(
  fields: IBillingStateWrite,
): FirebaseFirestore.DocumentData {
  const write = Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  );
  return { ...write, updatedAt: new Date().toISOString() };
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

function parseSubscriptionPlan(
  id: string,
  data: FirebaseFirestore.DocumentData,
): ISubscriptionPlanSummary | null {
  const name = typeof data.name === 'string' ? data.name.trim() : '';
  const monthlyCreditAllowance =
    typeof data.monthlyCreditAllowance === 'number'
      ? data.monthlyCreditAllowance
      : NaN;
  const storageLimitBytes = parseOptionalPositiveInteger(data.storageLimitBytes);
  const dailySlideDeckLimit = parseOptionalPositiveInteger(data.dailySlideDeckLimit);
  const monthlyPriceCents = parseOptionalPositiveInteger(data.monthlyPriceCents);
  const isFreePlan = data.isFreePlan === true;
  const stripePriceId = parseOptionalNonEmptyString(data.stripePriceId);

  if (
    !name ||
    !Number.isFinite(monthlyCreditAllowance) ||
    monthlyCreditAllowance < 0 ||
    storageLimitBytes === undefined ||
    dailySlideDeckLimit === undefined
  ) {
    return null;
  }

  if (!isFreePlan && (!stripePriceId || !monthlyPriceCents || monthlyPriceCents <= 0)) {
    return null;
  }

  return {
    usageLimitsSetupId: id,
    name,
    description: typeof data.description === 'string' ? data.description : undefined,
    monthlyCreditAllowance,
    storageLimitBytes,
    dailySlideDeckLimit,
    monthlyPriceCents: isFreePlan ? 0 : monthlyPriceCents ?? 0,
    stripePriceId,
    isFreePlan,
    displayOrder: parseOptionalPositiveInteger(data.displayOrder) ?? 0,
  };
}

export async function listPublicSubscriptionPlans(): Promise<ISubscriptionPlanSummary[]> {
  const collection = getFirestore().collection(USAGE_LIMITS_SETUPS_COLLECTION);
  const [publicSnapshot, freeSnapshot] = await Promise.all([
    collection.where('isPublicPlan', '==', true).get(),
    collection.where('isFreePlan', '==', true).get(),
  ]);
  const plansById = new Map<string, ISubscriptionPlanSummary>();

  for (const doc of [...publicSnapshot.docs, ...freeSnapshot.docs]) {
    if (plansById.has(doc.id)) {
      continue;
    }

    const plan = parseSubscriptionPlan(doc.id, doc.data());
    if (plan) {
      plansById.set(doc.id, plan);
    }
  }

  return Array.from(plansById.values()).sort(
    (a, b) => a.displayOrder - b.displayOrder || a.monthlyPriceCents - b.monthlyPriceCents,
  );
}

async function getSubscriptionPlanBySetupId(
  usageLimitsSetupId: string,
): Promise<ISubscriptionPlanSummary> {
  const snapshot = await getFirestore()
    .collection(USAGE_LIMITS_SETUPS_COLLECTION)
    .doc(usageLimitsSetupId)
    .get();
  const data = snapshot.data() ?? {};
  if (data.isPublicPlan !== true) {
    throw new BillingError('Selected paid plan is not available.', 'BILLING_NOT_READY');
  }
  const plan = snapshot.exists
    ? parseSubscriptionPlan(snapshot.id, data)
    : null;

  if (!plan || plan.isFreePlan || !plan.stripePriceId) {
    throw new BillingError('Selected paid plan is not available.', 'BILLING_NOT_READY');
  }

  return plan;
}

async function getSubscriptionPlanByStripePriceId(
  stripePriceId: string,
): Promise<ISubscriptionPlanSummary> {
  const snapshot = await getFirestore()
    .collection(USAGE_LIMITS_SETUPS_COLLECTION)
    .where('stripePriceId', '==', stripePriceId)
    .limit(1)
    .get();
  const doc = snapshot.docs[0];
  const plan = doc ? parseSubscriptionPlan(doc.id, doc.data()) : null;

  if (!plan) {
    throw new BillingError('Stripe price is not mapped to a StudyForge plan.', 'BILLING_NOT_READY');
  }

  return plan;
}

async function getUserGroupForUsageLimitsSetup(
  usageLimitsSetupId: string,
): Promise<string> {
  const snapshot = await getFirestore()
    .collection(USER_GROUPS_COLLECTION)
    .where('usageLimitsSetupId', '==', usageLimitsSetupId)
    .limit(2)
    .get();

  if (snapshot.empty) {
    throw new BillingError('No user group is mapped to this plan.', 'BILLING_NOT_READY');
  }

  if (snapshot.size > 1) {
    throw new BillingError('More than one user group is mapped to this plan.', 'BILLING_NOT_READY');
  }

  const group = snapshot.docs[0];
  if (!group) {
    throw new BillingError('No user group is mapped to this plan.', 'BILLING_NOT_READY');
  }

  return group.id;
}

async function getDefaultRegistrationGroupId(): Promise<string> {
  const snapshot = await getFirestore()
    .collection(USER_GROUPS_COLLECTION)
    .where('isDefaultRegistrationGroup', '==', true)
    .limit(2)
    .get();

  if (snapshot.empty) {
    throw new BillingError('Default Free user group is not configured.', 'BILLING_NOT_READY');
  }

  if (snapshot.size > 1) {
    throw new BillingError('More than one default Free user group is configured.', 'BILLING_NOT_READY');
  }

  const group = snapshot.docs[0];
  if (!group) {
    throw new BillingError('Default Free user group is not configured.', 'BILLING_NOT_READY');
  }

  return group.id;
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
    typeof periodData.overageAmountCents === 'number' ? periodData.overageAmountCents : 0;
  const reservedOverageAmountCents =
    typeof periodData.reservedOverageAmountCents === 'number'
      ? periodData.reservedOverageAmountCents
      : 0;
  const spentOverageCredits =
    typeof periodData.spentOverageCredits === 'number' ? periodData.spentOverageCredits : 0;
  const reservedOverageCredits =
    typeof periodData.reservedOverageCredits === 'number' ? periodData.reservedOverageCredits : 0;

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

export class BillingError extends Error {
  constructor(
    message: string,
    public readonly code:
      | 'PAYMENT_METHOD_REQUIRED'
      | 'PAY_AS_YOU_GO_DISABLED'
      | 'INVALID_CAP'
      | 'STRIPE_NOT_CONFIGURED'
      | 'BILLING_NOT_READY',
  ) {
    super(message);
    this.name = 'BillingError';
  }
}

function getStripeClient(secretKey: string): Stripe {
  return new Stripe(secretKey);
}

function canRecoverStripeSubscription(
  subscription: Stripe.Subscription,
): boolean {
  return (
    subscription.status !== 'canceled' &&
    subscription.status !== 'incomplete_expired'
  );
}

async function getRecoverableStripeSubscriptions(
  stripe: Stripe,
  customer: string,
): Promise<Stripe.Subscription[]> {
  const subscriptions: Stripe.Subscription[] = [];
  for await (const subscription of stripe.subscriptions.list({
    customer,
    status: 'all',
    limit: 100,
  })) {
    if (canRecoverStripeSubscription(subscription))
      subscriptions.push(subscription);
  }
  return subscriptions;
}

interface ICheckoutAttempt {
  id: string;
  stripePriceId: string;
  usageLimitsSetupId: string;
  successUrl: string;
  cancelUrl: string;
  sessionId?: string;
}

function parseCheckoutAttempt(
  data: FirebaseFirestore.DocumentData | undefined,
): ICheckoutAttempt | undefined {
  if (
    !data ||
    typeof data.id !== 'string' ||
    typeof data.stripePriceId !== 'string' ||
    typeof data.usageLimitsSetupId !== 'string' ||
    typeof data.successUrl !== 'string' ||
    typeof data.cancelUrl !== 'string'
  ) {
    return undefined;
  }
  return {
    id: data.id,
    stripePriceId: data.stripePriceId,
    usageLimitsSetupId: data.usageLimitsSetupId,
    successUrl: data.successUrl,
    cancelUrl: data.cancelUrl,
    sessionId: typeof data.sessionId === 'string' ? data.sessionId : undefined,
  };
}

async function openCheckoutSession(params: {
  stripe: Stripe;
  userId: string;
  customerId: string;
  request: Omit<ICheckoutAttempt, 'id' | 'sessionId'>;
}): Promise<string> {
  const { stripe, userId, customerId, request } = params;
  const db = getFirestore();
  const ref = billingStateRef(userId).parent.doc('checkout');

  for (let attemptNumber = 0; attemptNumber < 4; attemptNumber += 1) {
    if (
      (await getRecoverableStripeSubscriptions(stripe, customerId)).length > 0
    ) {
      throw new BillingError(
        'You already have a subscription. Manage it from the Usage page.',
        'BILLING_NOT_READY',
      );
    }

    const attempt = await db.runTransaction(async (transaction) => {
      const saved = parseCheckoutAttempt((await transaction.get(ref)).data());
      if (saved) return saved;
      const created: ICheckoutAttempt = { ...request, id: randomUUID() };
      transaction.set(ref, created);
      return created;
    });

    let sessionId = attempt.sessionId;
    if (!sessionId) {
      for await (const open of stripe.checkout.sessions.list({
        customer: customerId,
        status: 'open',
        limit: 100,
      })) {
        if (
          open.mode === 'subscription' &&
          open.metadata?.userId === userId &&
          !open.metadata.studyforgeCheckoutAttempt
        ) {
          await stripe.checkout.sessions.expire(open.id);
        }
      }
      try {
        const created = await stripe.checkout.sessions.create(
          {
            mode: 'subscription',
            customer: customerId,
            success_url: attempt.successUrl,
            cancel_url: attempt.cancelUrl,
            line_items: [{ price: attempt.stripePriceId, quantity: 1 }],
            allow_promotion_codes: true,
            metadata: {
              userId,
              usageLimitsSetupId: attempt.usageLimitsSetupId,
              studyforgeCheckoutAttempt: attempt.id,
            },
            subscription_data: {
              metadata: {
                userId,
                usageLimitsSetupId: attempt.usageLimitsSetupId,
                stripePriceId: attempt.stripePriceId,
              },
            },
          },
          { idempotencyKey: `studyforge-checkout:${attempt.id}` },
        );
        sessionId = created.id;
      } catch (error) {
        // A concurrent request may still create the session using this reservation.
        if (
          error instanceof Stripe.errors.StripeInvalidRequestError &&
          error.statusCode !== 409 &&
          error.code !== 'idempotency_key_in_use' &&
          error.headers?.['stripe-should-retry'] !== 'true'
        ) {
          await db.runTransaction(async (transaction) => {
            const current = await transaction.get(ref);
            if (current.get('id') === attempt.id && !current.get('sessionId')) {
              transaction.delete(ref);
            }
          });
        }
        throw error;
      }
    }
    const session = await stripe.checkout.sessions.retrieve(sessionId);

    if (
      session.status === 'open' &&
      attempt.stripePriceId === request.stripePriceId &&
      session.url
    ) {
      const saved = await db.runTransaction(async (transaction) => {
        if ((await transaction.get(ref)).get('id') !== attempt.id) return false;
        transaction.update(ref, { sessionId: session.id });
        return true;
      });
      if (saved) return session.url;
      continue;
    }

    if (session.status === 'open') {
      // When expiration loses to a completed payment, leave the reservation in place.
      await stripe.checkout.sessions.expire(session.id);
    } else if (session.status === 'complete') {
      const subscriptionId = stripeObjectId(session.subscription);
      if (
        !subscriptionId ||
        canRecoverStripeSubscription(
          await stripe.subscriptions.retrieve(subscriptionId),
        )
      ) {
        throw new BillingError(
          'This Checkout has completed. Check your subscription on the Usage page.',
          'BILLING_NOT_READY',
        );
      }
    } else if (session.status !== 'expired') {
      throw new BillingError(
        'Checkout is still being processed. Try again in a moment.',
        'BILLING_NOT_READY',
      );
    }

    await db.runTransaction(async (transaction) => {
      if ((await transaction.get(ref)).get('id') === attempt.id)
        transaction.delete(ref);
    });
  }

  throw new BillingError(
    'Checkout is already changing. Try again in a moment.',
    'BILLING_NOT_READY',
  );
}

export async function createBillingCheckoutSession(params: {
  userId: string;
  email?: string;
  usageLimitsSetupId: string;
  successUrl: string;
  cancelUrl: string;
  stripeSecretKey: string;
}): Promise<string> {
  const stripe = getStripeClient(params.stripeSecretKey);
  const billing = await getUserBillingState(params.userId);
  const plan = await getSubscriptionPlanBySetupId(params.usageLimitsSetupId);
  const stripePriceId = plan.stripePriceId;
  if (!stripePriceId) {
    throw new BillingError(
      'Selected paid plan is not available.',
      'BILLING_NOT_READY',
    );
  }

  let customerId = billing.stripeCustomerId;
  if (!customerId) {
    const customer = await stripe.customers.create(
      {
        email: params.email,
        metadata: { userId: params.userId },
      },
      { idempotencyKey: `billing-customer:${params.userId}` },
    );
    const ref = billingStateRef(params.userId);
    customerId = await getFirestore().runTransaction(async (transaction) => {
      const existing = parseOptionalNonEmptyString(
        (await transaction.get(ref)).get('stripeCustomerId'),
      );
      if (existing) return existing;
      transaction.set(
        ref,
        buildBillingStateWrite({
          stripeCustomerId: customer.id,
          billingStatus: 'payment_method_required',
          payAsYouGoEnabled: false,
          monthlyCapCents: billing.monthlyCapCents,
          pricePerCreditCents: billing.pricePerCreditCents,
          subscriptionStatus: 'none',
        }),
        { merge: true },
      );
      return customer.id;
    });
  }

  return openCheckoutSession({
    stripe,
    userId: params.userId,
    customerId,
    request: {
      usageLimitsSetupId: plan.usageLimitsSetupId,
      stripePriceId,
      successUrl: params.successUrl,
      cancelUrl: params.cancelUrl,
    },
  });
}

async function getStripeSubscriptionSchedule(
  stripe: Stripe,
  subscription: Stripe.Subscription,
): Promise<Stripe.SubscriptionSchedule | undefined> {
  const id = stripeObjectId(subscription.schedule);
  return id ? stripe.subscriptionSchedules.retrieve(id) : undefined;
}

async function scheduleBillingDowngrade(params: {
  stripe: Stripe;
  userId: string;
  subscription: Stripe.Subscription;
  schedule?: Stripe.SubscriptionSchedule;
  sourcePriceId: string;
  targetPriceId: string;
  effectiveAt: number;
}): Promise<void> {
  const {
    stripe,
    userId,
    subscription,
    schedule,
    sourcePriceId,
    targetPriceId,
    effectiveAt,
  } = params;
  const db = getFirestore();
  const ref = billingStateRef(userId).parent.doc('downgrade');
  const nextPhase = futureSchedulePhase(schedule);

  if (
    schedule?.metadata?.[DOWNGRADE_OPERATION_KEY] &&
    nextPhase?.start_date === effectiveAt &&
    stripeObjectId(nextPhase.items[0]?.price) === targetPriceId
  )
    return;

  const operation = await db.runTransaction(async (transaction) => {
    const saved = (await transaction.get(ref)).data();
    const samePeriod =
      saved?.subscriptionId === subscription.id &&
      saved?.effectiveAt === effectiveAt;
    const matches =
      samePeriod &&
      saved?.targetPriceId === targetPriceId &&
      typeof saved?.id === 'string';
    const savedScheduleId =
      typeof saved?.scheduleId === 'string' ? saved.scheduleId : undefined;
    if (
      schedule &&
      (nextPhase ||
        !matches ||
        (savedScheduleId && savedScheduleId !== schedule.id))
    ) {
      throw new BillingError(
        'A subscription change is already scheduled. Undo it before making another change.',
        'BILLING_NOT_READY',
      );
    }
    if (
      matches &&
      typeof saved?.id === 'string' &&
      (schedule || !savedScheduleId)
    ) {
      return { id: saved.id, scheduleId: savedScheduleId };
    }
    if (samePeriod && !savedScheduleId) {
      throw new BillingError(
        'Another downgrade is being processed. Reopen the original plan change to retry it.',
        'BILLING_NOT_READY',
      );
    }
    const id = randomUUID();
    transaction.set(ref, {
      id,
      subscriptionId: subscription.id,
      targetPriceId,
      effectiveAt,
    });
    return { id, scheduleId: undefined };
  });

  const initial =
    schedule && schedule.id === operation.scheduleId
      ? schedule
      : await stripe.subscriptionSchedules.create(
          { from_subscription: subscription.id },
          {
            idempotencyKey: `studyforge-downgrade:${operation.id}`,
          },
        );
  if (schedule && schedule.id !== initial.id) {
    throw new BillingError(
      'The subscription schedule changed. Refresh the Usage page and try again.',
      'BILLING_NOT_READY',
    );
  }

  await db.runTransaction(async (transaction) => {
    if ((await transaction.get(ref)).get('id') !== operation.id) {
      throw new BillingError(
        'Another plan change is being processed. Try again in a moment.',
        'BILLING_NOT_READY',
      );
    }
    transaction.update(ref, { scheduleId: initial.id });
  });

  const liveSchedule = await stripe.subscriptionSchedules.retrieve(initial.id);
  const liveNext = futureSchedulePhase(liveSchedule);
  if (
    liveSchedule.metadata?.[DOWNGRADE_OPERATION_KEY] === operation.id &&
    liveNext &&
    stripeObjectId(liveNext.items[0]?.price) === targetPriceId
  )
    return;

  const update = buildDowngradeScheduleUpdate(
    liveSchedule,
    sourcePriceId,
    targetPriceId,
    effectiveAt,
    operation.id,
  );
  if (!update) {
    throw new BillingError(
      'The paid period changed. Refresh the Usage page and try again.',
      'BILLING_NOT_READY',
    );
  }
  await stripe.subscriptionSchedules.update(liveSchedule.id, update, {
    idempotencyKey: `studyforge-downgrade:${operation.id}:phases`,
  });
}

export async function createBillingPortalSession(params: {
  userId: string;
  returnUrl: string;
  stripeSecretKey: string;
  action?: ICreateBillingPortalSessionRequest['action'];
  usageLimitsSetupId?: string;
  downgradeConfirmation?: ICreateBillingPortalSessionRequest['downgradeConfirmation'];
}): Promise<ICreateBillingPortalSessionResponse> {
  const stripe = getStripeClient(params.stripeSecretKey);
  const billing = await getUserBillingState(params.userId);
  const customerId = billing.stripeCustomerId;

  if (!customerId) {
    throw new BillingError('Billing is not set up yet.', 'BILLING_NOT_READY');
  }

  const openPortal = async (
    flow?: Stripe.BillingPortal.SessionCreateParams.FlowData,
    configuration?: string,
  ) => {
    const session = await stripe.billingPortal.sessions.create({
      customer: customerId,
      configuration:
        configuration ?? (await getManagedPortalConfiguration(stripe)),
      return_url: params.returnUrl,
      flow_data: flow,
    });
    return { portalUrl: session.url };
  };

  if (!params.action || params.action === 'manage') return openPortal();

  const subscriptions = await getRecoverableStripeSubscriptions(
    stripe,
    customerId,
  );
  const subscription = subscriptions[0];
  if (
    !subscription ||
    subscriptions.length !== 1 ||
    (subscription.metadata.userId &&
      subscription.metadata.userId !== params.userId)
  ) {
    throw new BillingError(
      'Open Manage billing to review your subscriptions before changing your plan.',
      'BILLING_NOT_READY',
    );
  }

  let schedule = await getStripeSubscriptionSchedule(stripe, subscription);
  const cancellationAt = scheduledCancellationAt(subscription);
  const upcomingPhase = futureSchedulePhase(schedule);
  const returnToUsage: Stripe.BillingPortal.SessionCreateParams.FlowData.AfterCompletion =
    {
      type: 'redirect',
      redirect: { return_url: params.returnUrl },
    };

  if (params.action === 'undo_change') {
    if (cancellationAt && !schedule && cancellationAt > Date.now() / 1000) {
      const update: Stripe.SubscriptionUpdateParams =
        subscription.cancel_at_period_end
          ? { cancel_at_period_end: false }
          : { cancel_at: '' };
      await stripe.subscriptions.update(subscription.id, update);
    } else if (
      isStudyForgeDowngradeSchedule(schedule) &&
      upcomingPhase &&
      upcomingPhase.start_date > Date.now() / 1000
    ) {
      await stripe.subscriptionSchedules.release(schedule.id);
    } else {
      await syncUserSubscription(stripe, subscription.id, params.userId);
      throw new BillingError(
        'This change is no longer scheduled. Refresh the Usage page.',
        'BILLING_NOT_READY',
      );
    }

    await syncUserSubscription(stripe, subscription.id, params.userId);
    return { subscriptionUpdated: true };
  }

  if (
    isStudyForgeDowngradeSchedule(schedule) &&
    !upcomingPhase &&
    schedule.phases.length > 1 &&
    schedule.current_phase?.start_date === schedule.phases.at(-1)?.start_date
  ) {
    await stripe.subscriptionSchedules.release(schedule.id);
    schedule = undefined;
  }

  const isConfirmingDowngrade =
    params.action === 'change_plan' && !!params.downgradeConfirmation;
  if (cancellationAt || (upcomingPhase && !isConfirmingDowngrade)) {
    throw new BillingError(
      'Undo the scheduled change before making another change.',
      'BILLING_NOT_READY',
    );
  }

  if (params.action === 'cancel') {
    return openPortal({
      type: 'subscription_cancel',
      subscription_cancel: { subscription: subscription.id },
      after_completion: returnToUsage,
    });
  }

  if (
    !params.usageLimitsSetupId ||
    subscription.status !== 'active' ||
    subscription.items.data.length !== 1 ||
    subscription.pending_update ||
    subscription.collection_method !== 'charge_automatically'
  ) {
    throw new BillingError(
      'Resolve any billing issues before switching plans.',
      'BILLING_NOT_READY',
    );
  }

  const item = subscription.items.data[0];
  const [target, source] = await Promise.all([
    getSubscriptionPlanBySetupId(params.usageLimitsSetupId),
    getSubscriptionPlanByStripePriceId(item.price.id),
  ]);
  if (!target.stripePriceId || target.stripePriceId === item.price.id) {
    throw new BillingError(
      'Choose a different paid plan.',
      'BILLING_NOT_READY',
    );
  }

  const price = await stripe.prices.retrieve(target.stripePriceId);
  if (
    !price.active ||
    price.currency !== item.price.currency ||
    price.unit_amount == null ||
    item.price.unit_amount == null ||
    price.recurring?.interval !== 'month' ||
    price.recurring.interval_count !== 1 ||
    item.price.recurring?.interval !== 'month' ||
    item.price.recurring.interval_count !== 1 ||
    price.recurring.usage_type !== 'licensed' ||
    item.price.recurring.usage_type !== 'licensed' ||
    item.quantity !== 1 ||
    price.unit_amount !== target.monthlyPriceCents ||
    price.unit_amount === item.price.unit_amount
  ) {
    throw new BillingError(
      'This plan switch is unavailable. Open Manage billing for your current subscription.',
      'BILLING_NOT_READY',
    );
  }

  const downgrade = price.unit_amount < item.price.unit_amount;
  if (downgrade && !isHostedDowngradeVerified(item.price.id, price.id)) {
    const quote = {
      effectiveAt: new Date(item.current_period_end * 1000).toISOString(),
      sourceUsageLimitsSetupId: source.usageLimitsSetupId,
      usageLimitsSetupId: target.usageLimitsSetupId,
      destinationPlanName: target.name,
      monthlyPriceCents: target.monthlyPriceCents,
    };
    if (!params.downgradeConfirmation) return { downgradeQuote: quote };
    if (
      params.downgradeConfirmation.effectiveAt !== quote.effectiveAt ||
      params.downgradeConfirmation.sourceUsageLimitsSetupId !==
        quote.sourceUsageLimitsSetupId ||
      params.downgradeConfirmation.monthlyPriceCents !==
        quote.monthlyPriceCents ||
      item.current_period_end <= Date.now() / 1000
    ) {
      throw new BillingError(
        'The plan price or renewal details changed. Open the plan again to review the new details.',
        'BILLING_NOT_READY',
      );
    }
    await scheduleBillingDowngrade({
      stripe,
      userId: params.userId,
      subscription,
      schedule,
      sourcePriceId: item.price.id,
      targetPriceId: price.id,
      effectiveAt: item.current_period_end,
    });
    await syncUserSubscription(stripe, subscription.id, params.userId);
    return { subscriptionUpdated: true };
  }

  if (schedule) {
    throw new BillingError(
      'Open Manage billing to review the existing subscription schedule.',
      'BILLING_NOT_READY',
    );
  }

  const configuration = await getManagedPortalConfiguration(stripe, {
    kind: downgrade ? 'downgrade' : 'upgrade',
    price,
  });
  return openPortal(
    {
      type: 'subscription_update_confirm',
      subscription_update_confirm: {
        subscription: subscription.id,
        items: [{ id: item.id, price: price.id, quantity: 1 }],
      },
      after_completion: returnToUsage,
    },
    configuration,
  );
}

export async function updatePayAsYouGoSettings(
  userId: string,
  request: IUpdatePayAsYouGoSettingsRequest,
): Promise<IUserBillingState> {
  if (
    !Number.isFinite(request.monthlyCapCents) ||
    request.monthlyCapCents <= 0
  ) {
    throw new BillingError(
      'Monthly cap must be greater than zero.',
      'INVALID_CAP',
    );
  }

  const config = await getBillingConfig();
  const ref = billingStateRef(userId);
  const updated = await getFirestore().runTransaction(async (transaction) => {
    const billing = parseUserBillingState((await transaction.get(ref)).data(), {
      defaultPricePerCreditCents: config.pricePerCreditCents,
    });
    if (request.enabled) {
      if (!billing.defaultPaymentMethodId) {
        throw new BillingError(
          'Add a payment method before enabling pay-as-you-go.',
          'PAYMENT_METHOD_REQUIRED',
        );
      }
      const cancellation = billing.scheduledSubscriptionChange;
      if (
        billing.billingStatus !== 'active' ||
        (cancellation?.kind === 'cancellation' &&
          Date.parse(cancellation.effectiveAt) <= Date.now())
      ) {
        throw new BillingError(
          'Billing is not active yet.',
          'BILLING_NOT_READY',
        );
      }
    }

    const settings = {
      payAsYouGoEnabled: request.enabled,
      monthlyCapCents: Math.floor(request.monthlyCapCents),
    };
    const write = buildBillingStateWrite(settings);
    transaction.set(ref, write, { merge: true });
    return {
      ...billing,
      ...settings,
      updatedAt:
        typeof write.updatedAt === 'string' ? write.updatedAt : undefined,
    };
  });
  await syncUsageSummaryAfterBillingChange(userId);
  return updated;
}

function stripeIdFromUnknown(value: unknown): string | undefined {
  if (typeof value === 'string' && value.length > 0) {
    return value;
  }
  if (isRecord(value) && typeof value.id === 'string' && value.id.length > 0) {
    return value.id;
  }
  return undefined;
}

async function resolveDefaultPaymentMethodId(
  stripe: Stripe,
  customerId: string,
): Promise<string | undefined> {
  const customer = await stripe.customers.retrieve(customerId);
  if (!isActiveStripeCustomer(customer)) {
    return undefined;
  }

  const fromInvoiceSettings = stripeIdFromUnknown(
    customer.invoice_settings?.default_payment_method,
  );
  if (fromInvoiceSettings) {
    return fromInvoiceSettings;
  }

  const paymentMethods = await stripe.paymentMethods.list({
    customer: customerId,
    type: 'card',
    limit: 1,
  });
  return paymentMethods.data[0]?.id;
}

async function ensureCustomerDefaultPaymentMethod(
  stripe: Stripe,
  customerId: string,
  paymentMethodId: string,
): Promise<void> {
  await stripe.customers.update(customerId, {
    invoice_settings: {
      default_payment_method: paymentMethodId,
    },
  });
}

function mapStripeSubscriptionStatus(
  status: Stripe.Subscription.Status,
): SubscriptionStatus {
  if (status === 'incomplete_expired') return 'canceled';
  return isSubscriptionStatus(status) ? status : 'none';
}

function shouldAssignPaidPlan(status: SubscriptionStatus): boolean {
  return status === 'active' || status === 'trialing' || status === 'past_due';
}

function isSameBillingSnapshot(
  a: FirebaseFirestore.DocumentSnapshot,
  b: FirebaseFirestore.DocumentSnapshot,
): boolean {
  return a.updateTime
    ? Boolean(b.updateTime && a.updateTime.isEqual(b.updateTime))
    : !b.updateTime;
}

async function readScheduledSubscriptionChange(
  stripe: Stripe,
  subscription: Stripe.Subscription,
): Promise<IScheduledSubscriptionChange | undefined> {
  const cancellationAt = scheduledCancellationAt(subscription);
  if (cancellationAt) {
    return {
      kind: 'cancellation',
      effectiveAt: new Date(cancellationAt * 1000).toISOString(),
      destinationPlanName: 'Free',
    };
  }

  const schedule = await getStripeSubscriptionSchedule(stripe, subscription);
  const futurePhase = futureSchedulePhase(schedule);
  const currentPrice = subscription.items.data[0]?.price;
  const futurePriceId = stripeObjectId(futurePhase?.items[0]?.price);
  if (
    !futurePhase ||
    !futurePriceId ||
    !currentPrice ||
    futurePriceId === currentPrice.id ||
    !isStudyForgeDowngradeSchedule(schedule)
  ) {
    return undefined;
  }

  const plan = await getSubscriptionPlanByStripePriceId(futurePriceId);
  return {
    kind: 'downgrade',
    effectiveAt: new Date(futurePhase.start_date * 1000).toISOString(),
    destinationPlanName: plan.name,
  };
}

async function resolveSubscriptionForSync(
  stripe: Stripe,
  eventSubscription: Stripe.Subscription,
  billing: IUserBillingState,
  userId: string,
): Promise<Stripe.Subscription | undefined> {
  const eventCustomerId = stripeObjectId(eventSubscription.customer);
  if (
    !eventCustomerId ||
    (billing.stripeCustomerId && billing.stripeCustomerId !== eventCustomerId)
  )
    return undefined;

  const currentId = billing.stripeSubscriptionId;
  if (currentId && currentId !== eventSubscription.id) {
    const current = await stripe.subscriptions.retrieve(currentId);
    if (
      canRecoverStripeSubscription(current) ||
      !canRecoverStripeSubscription(eventSubscription)
    )
      return undefined;
  }

  if (canRecoverStripeSubscription(eventSubscription)) return eventSubscription;
  if (!currentId) return undefined;

  const otherSubscriptions = await getRecoverableStripeSubscriptions(
    stripe,
    eventCustomerId,
  );
  const replacements = otherSubscriptions.filter(
    (subscription) =>
      (!subscription.metadata.userId ||
        subscription.metadata.userId === userId) &&
      shouldAssignPaidPlan(mapStripeSubscriptionStatus(subscription.status)),
  );
  if (replacements.length > 1) {
    logger.warn('Multiple paid Stripe subscriptions require review', {
      userId,
      customerId: eventCustomerId,
    });
    return undefined;
  }
  return replacements[0] ?? eventSubscription;
}

async function resolvePaidSubscriptionPlan(
  stripe: Stripe,
  subscription: Stripe.Subscription,
  billing: IUserBillingState,
): Promise<ISubscriptionPlanSummary | undefined> {
  const item = subscription.items.data[0];
  if (!item)
    throw new Error(`Stripe subscription ${subscription.id} has no plan item.`);
  const nextPlan = await getSubscriptionPlanByStripePriceId(item.price.id);
  if (
    billing.stripeSubscriptionId !== subscription.id ||
    !billing.stripePriceId ||
    billing.stripePriceId === item.price.id
  ) {
    return nextPlan;
  }

  const previousPlan = await getSubscriptionPlanByStripePriceId(
    billing.stripePriceId,
  );
  if (nextPlan.monthlyPriceCents <= previousPlan.monthlyPriceCents)
    return nextPlan;

  // Portal payment confirmation and invoice events can arrive after a subscription update.
  const invoiceId = stripeObjectId(subscription.latest_invoice);
  const invoice = invoiceId
    ? await stripe.invoices.retrieve(invoiceId)
    : undefined;
  return invoice?.status === 'paid' ? nextPlan : undefined;
}

async function syncUserSubscription(
  stripe: Stripe,
  subscriptionId: string,
  knownUserId?: string,
  defaultPaymentMethodId?: string,
): Promise<void> {
  const db = getFirestore();
  let userId = knownUserId;
  if (!userId) {
    const subscription = await stripe.subscriptions.retrieve(subscriptionId);
    userId = subscription.metadata.userId;
    if (!userId) {
      const customerId = stripeObjectId(subscription.customer);
      const customer = customerId
        ? await stripe.customers.retrieve(customerId)
        : undefined;
      if (customer && isActiveStripeCustomer(customer))
        userId = customer.metadata.userId;
    }
  }
  if (!userId) return;

  const ref = billingStateRef(userId);
  const userRef = db.collection(USERS_COLLECTION).doc(userId);
  const config = await getBillingConfig();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const before = await ref.get();
    const billing = parseUserBillingState(before.data(), {
      defaultPricePerCreditCents: config.pricePerCreditCents,
    });
    const current = await stripe.subscriptions.retrieve(subscriptionId);
    if (current.metadata.userId && current.metadata.userId !== userId) return;
    const subscription = await resolveSubscriptionForSync(
      stripe,
      current,
      billing,
      userId,
    );
    if (!subscription) return;

    const status = mapStripeSubscriptionStatus(subscription.status);
    const free = status === 'canceled' || status === 'unpaid';
    const plan = shouldAssignPaidPlan(status)
      ? await resolvePaidSubscriptionPlan(stripe, subscription, billing)
      : undefined;
    const group = free
      ? await getDefaultRegistrationGroupId()
      : plan
        ? await getUserGroupForUsageLimitsSetup(plan.usageLimitsSetupId)
        : undefined;
    const periodEnd = subscription.items.data[0]?.current_period_end;
    const scheduledChange = free
      ? undefined
      : await readScheduledSubscriptionChange(stripe, subscription);
    const write = buildBillingStateWrite({
      stripeCustomerId: stripeObjectId(subscription.customer),
      stripeSubscriptionId: subscription.id,
      defaultPaymentMethodId:
        defaultPaymentMethodId && subscription.id === subscriptionId
          ? defaultPaymentMethodId
          : undefined,
      subscriptionStatus: status,
      billingStatus:
        status === 'canceled'
          ? 'none'
          : status === 'unpaid' || status === 'past_due'
            ? 'past_due'
            : shouldAssignPaidPlan(status)
              ? 'active'
              : billing.billingStatus,
      cancelAtPeriodEnd: scheduledChange?.kind === 'cancellation',
      ...(free ? { payAsYouGoEnabled: false } : {}),
    });
    write.subscriptionCurrentPeriodEnd =
      periodEnd && !free
        ? new Date(periodEnd * 1000).toISOString()
        : FieldValue.delete();
    write.scheduledSubscriptionChange = scheduledChange ?? FieldValue.delete();
    if (free) {
      write.stripePriceId = FieldValue.delete();
      write.subscriptionUsageLimitsSetupId = FieldValue.delete();
      write.subscriptionUserGroupId = FieldValue.delete();
    } else if (plan && group) {
      write.stripePriceId = plan.stripePriceId;
      write.subscriptionUsageLimitsSetupId = plan.usageLimitsSetupId;
      write.subscriptionUserGroupId = group;
    }
    if (free && billing.stripePriceId) {
      write.collectRemainingOverage = true;
    }

    const saved = await db.runTransaction(async (transaction) => {
      if (!isSameBillingSnapshot(before, await transaction.get(ref)))
        return false;
      transaction.set(ref, write, { merge: true });
      if (group) {
        transaction.set(
          userRef,
          {
            userGroupId: group,
            updatedAt: write.updatedAt,
            updatedBy: 'stripe-billing',
          },
          { merge: true },
        );
      }
      return true;
    });
    if (saved) {
      await syncUsageSummaryAfterBillingChange(userId);
      return;
    }
  }
  throw new Error(
    `Billing changed repeatedly while syncing subscription ${subscriptionId}.`,
  );
}

async function syncUsageSummaryAfterBillingChange(
  userId: string,
): Promise<void> {
  const { getUserUsageSummary } = await import('./usage-limits-service');
  const ref = billingStateRef(userId);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const before = await ref.get();
    await getUserUsageSummary(userId);
    if (isSameBillingSnapshot(before, await ref.get())) return;
  }
  throw new Error(
    'Billing changed repeatedly while refreshing the usage summary.',
  );
}

async function disablePayAsYouGoAfterOverageFailure(
  stripe: Stripe,
  invoice: Stripe.Invoice,
): Promise<void> {
  const metadata = invoice.metadata;
  const customerId = stripeObjectId(invoice.customer);
  if (
    !customerId ||
    (!metadata?.usagePeriodKey && !metadata?.studyforgeOverageAttempt)
  )
    return;

  const customer = metadata.userId
    ? undefined
    : await stripe.customers.retrieve(customerId);
  const userId =
    metadata.userId ||
    (customer && isActiveStripeCustomer(customer)
      ? customer.metadata.userId
      : undefined);
  if (!userId) return;

  const ref = billingStateRef(userId);
  const matchedCustomer = await getFirestore().runTransaction(
    async (transaction) => {
      const state = await transaction.get(ref);
      if (state.get('stripeCustomerId') !== customerId) return false;
      if (state.get('payAsYouGoEnabled') === true) {
        transaction.update(
          ref,
          buildBillingStateWrite({ payAsYouGoEnabled: false }),
        );
      }
      return true;
    },
  );
  if (matchedCustomer) await syncUsageSummaryAfterBillingChange(userId);
}

export async function handleStripeBillingWebhook(params: {
  rawBody: Buffer;
  signature: string;
  stripeSecretKey: string;
  stripeWebhookSecret: string;
}): Promise<void> {
  const stripe = getStripeClient(params.stripeSecretKey);
  const event = stripe.webhooks.constructEvent(
    params.rawBody,
    params.signature,
    params.stripeWebhookSecret,
  );

  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object;
      const userId = session.metadata?.userId;
      const customerId = stripeObjectId(session.customer);
      const subscriptionId = stripeObjectId(session.subscription);
      if (!userId || !customerId || !subscriptionId) return;

      const defaultPaymentMethodId = await resolveDefaultPaymentMethodId(
        stripe,
        customerId,
      );
      if (defaultPaymentMethodId) {
        await ensureCustomerDefaultPaymentMethod(
          stripe,
          customerId,
          defaultPaymentMethodId,
        );
      }
      await syncUserSubscription(
        stripe,
        subscriptionId,
        userId,
        defaultPaymentMethodId,
      );
      break;
    }
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
    case 'customer.subscription.paused':
    case 'customer.subscription.resumed':
    case 'customer.subscription.pending_update_applied':
    case 'customer.subscription.pending_update_expired': {
      const subscription = event.data.object;
      await syncUserSubscription(
        stripe,
        subscription.id,
        subscription.metadata?.userId,
      );
      break;
    }
    case 'subscription_schedule.created':
    case 'subscription_schedule.updated':
    case 'subscription_schedule.released':
    case 'subscription_schedule.canceled':
    case 'subscription_schedule.completed':
    case 'subscription_schedule.aborted': {
      const schedule = event.data.object;
      const subscriptionId = stripeObjectId(
        schedule.subscription ?? schedule.released_subscription,
      );
      if (subscriptionId) await syncUserSubscription(stripe, subscriptionId);
      break;
    }
    case 'customer.updated': {
      const customer = event.data.object;
      const userId = customer.metadata?.userId;
      if (!userId) return;

      const ref = billingStateRef(userId);
      const defaultPaymentMethodId = await resolveDefaultPaymentMethodId(
        stripe,
        customer.id,
      );
      await getFirestore().runTransaction(async (transaction) => {
        const state = await transaction.get(ref);
        const billing = parseUserBillingState(state.data());
        if (billing.stripeCustomerId !== customer.id) return;
        const write = buildBillingStateWrite({
          ...(defaultPaymentMethodId
            ? { defaultPaymentMethodId }
            : { payAsYouGoEnabled: false }),
        });
        if (!defaultPaymentMethodId)
          write.defaultPaymentMethodId = FieldValue.delete();
        transaction.set(ref, write, { merge: true });
      });
      await syncUsageSummaryAfterBillingChange(userId);
      break;
    }
    case 'invoice.payment_failed':
    case 'invoice.paid': {
      const invoice = event.data.object;
      // Standalone invoices, including StudyForge overage, have no subscription parent.
      const legacySubscription = Reflect.get(invoice, 'subscription');
      const subscriptionId =
        stripeObjectId(invoice.parent?.subscription_details?.subscription) ??
        stripeIdFromUnknown(legacySubscription);
      if (subscriptionId) {
        await syncUserSubscription(stripe, subscriptionId);
      } else if (event.type === 'invoice.payment_failed') {
        await disablePayAsYouGoAfterOverageFailure(stripe, invoice);
      }
      break;
    }
    default:
      break;
  }
}

interface IOverageInvoiceAttempt {
  id: string;
  amountCents: number;
  invoiceId?: string;
}

function readOverageInvoiceAttempt(
  value: unknown,
): IOverageInvoiceAttempt | undefined {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    typeof value.amountCents !== 'number'
  )
    return undefined;
  return {
    id: value.id,
    amountCents: value.amountCents,
    invoiceId: parseOptionalNonEmptyString(value.invoiceId),
  };
}

async function findExistingOverageInvoice(
  stripe: Stripe,
  customerId: string,
  userId: string,
  periodKey: string,
  attemptId: string,
): Promise<{ pending?: Stripe.Invoice; paidCents: number }> {
  let pending: Stripe.Invoice | undefined;
  let paidCents = 0;
  for await (const invoice of stripe.invoices.list({
    customer: customerId,
    limit: 100,
  })) {
    if (
      invoice.metadata?.userId !== userId ||
      invoice.metadata.usagePeriodKey !== periodKey ||
      !/^\d+$/.test(invoice.metadata.invoicedAmountCents ?? '')
    )
      continue;
    if (invoice.metadata.studyforgeOverageAttempt === attemptId)
      return { pending: invoice, paidCents: 0 };
    if (invoice.status === 'paid')
      paidCents += Number(invoice.metadata.invoicedAmountCents);
    if (invoice.status === 'draft' || invoice.status === 'open')
      pending = invoice;
  }
  return { pending, paidCents };
}

async function collectPeriodOverage(
  stripe: Stripe,
  customerId: string,
  ref: FirebaseFirestore.DocumentReference,
): Promise<boolean> {
  const db = getFirestore();
  const attempt = await db.runTransaction(async (transaction) => {
    const period = await transaction.get(ref);
    const pending = readOverageInvoiceAttempt(
      period.get('pendingOverageInvoice'),
    );
    if (pending) return pending;

    const amount =
      parseOptionalPositiveInteger(period.get('invoicedOverageAmountCents')) ??
      0;
    const accrued = period.get('overageAmountCents');
    const amountCents =
      (typeof accrued === 'number' ? roundInvoiceAmountCents(accrued) : 0) -
      amount;
    if (amountCents <= 0) return undefined;

    const created: IOverageInvoiceAttempt = { id: randomUUID(), amountCents };
    transaction.update(ref, { pendingOverageInvoice: created });
    return created;
  });
  if (!attempt) return false;

  const idempotencyKey = `studyforge-overage:${attempt.id}`;
  const userId = ref.parent.parent?.id;
  if (!userId) throw new Error(`Missing user for overage period ${ref.path}.`);
  let invoiceId = attempt.invoiceId;
  let amountCents = attempt.amountCents;
  if (!invoiceId) {
    // Older versions could leave a paid or open invoice without a corresponding Firestore write.
    const recovered = await findExistingOverageInvoice(
      stripe,
      customerId,
      userId,
      ref.id,
      attempt.id,
    );
    const remaining = await db.runTransaction(async (transaction) => {
      const period = await transaction.get(ref);
      const pending = readOverageInvoiceAttempt(
        period.get('pendingOverageInvoice'),
      );
      if (pending?.id !== attempt.id || pending.invoiceId) return 0;
      const accounted =
        parseOptionalPositiveInteger(
          period.get('invoicedOverageAmountCents'),
        ) ?? 0;
      if (recovered.paidCents <= accounted) return pending.amountCents;

      const outstanding = Math.max(
        0,
        pending.amountCents - (recovered.paidCents - accounted),
      );
      transaction.update(ref, {
        invoicedOverageAmountCents: recovered.paidCents,
        pendingOverageInvoice: outstanding
          ? { id: attempt.id, amountCents: outstanding }
          : FieldValue.delete(),
      });
      return outstanding;
    });
    if (!remaining) return false;

    amountCents = recovered.pending
      ? Number(recovered.pending.metadata?.invoicedAmountCents)
      : remaining;
    invoiceId =
      recovered.pending?.id ??
      (
        await stripe.invoices.create(
          {
            customer: customerId,
            auto_advance: false,
            collection_method: 'charge_automatically',
            pending_invoice_items_behavior: 'exclude',
            metadata: {
              userId,
              usagePeriodKey: ref.id,
              invoicedAmountCents: String(amountCents),
              studyforgeOverageAttempt: attempt.id,
            },
          },
          { idempotencyKey: `${idempotencyKey}:invoice` },
        )
      ).id;
    const saved = await db.runTransaction(async (transaction) => {
      const pending = readOverageInvoiceAttempt(
        (await transaction.get(ref)).get('pendingOverageInvoice'),
      );
      if (
        pending?.id !== attempt.id ||
        (pending.invoiceId && pending.invoiceId !== invoiceId)
      )
        return false;
      transaction.update(ref, {
        pendingOverageInvoice: { id: attempt.id, invoiceId, amountCents },
      });
      return true;
    });
    if (!saved) return false;
  }

  let invoice = await stripe.invoices.retrieve(invoiceId);
  if (invoice.status === 'draft') {
    // The persisted invoice survives Stripe's idempotency key retention window.
    if (invoice.lines.data.length === 0) {
      await stripe.invoices.addLines(
        invoice.id,
        {
          lines: [
            {
              amount: amountCents,
              description: `StudyForge pay-as-you-go overage for ${ref.id}`,
            },
          ],
        },
        { idempotencyKey: `${idempotencyKey}:lines` },
      );
    }
    invoice = await stripe.invoices.finalizeInvoice(
      invoice.id,
      {},
      { idempotencyKey: `${idempotencyKey}:finalize` },
    );
  }
  if (invoice.status === 'open')
    invoice = await stripe.invoices.pay(invoice.id);
  if (invoice.status !== 'paid')
    throw new Error(
      `Overage invoice ${invoice.id} has status ${invoice.status}.`,
    );

  return db.runTransaction(async (transaction) => {
    const pending = readOverageInvoiceAttempt(
      (await transaction.get(ref)).get('pendingOverageInvoice'),
    );
    if (pending?.id !== attempt.id) return false;
    transaction.update(ref, {
      invoicedOverageAmountCents: FieldValue.increment(pending.amountCents),
      pendingOverageInvoice: FieldValue.delete(),
      updatedAt: new Date().toISOString(),
    });
    return true;
  });
}

export async function processMonthlyOverageInvoices(
  stripeSecretKey: string,
): Promise<number> {
  const stripe = getStripeClient(stripeSecretKey);
  const pageSize = 100;
  const currentPeriod = buildUsagePeriodKey();
  let invoicedCount = 0;
  let lastUserDoc: FirebaseFirestore.QueryDocumentSnapshot | undefined;

  while (true) {
    let usersQuery = getFirestore()
      .collection(USERS_COLLECTION)
      .select()
      .limit(pageSize);
    if (lastUserDoc) usersQuery = usersQuery.startAfter(lastUserDoc);
    const usersSnapshot = await usersQuery.get();

    for (const userDoc of usersSnapshot.docs) {
      const billing = await billingStateRef(userDoc.id).get();
      const customerId = parseOptionalNonEmptyString(
        billing.get('stripeCustomerId'),
      );
      const active = billing.get('billingStatus') === 'active';
      const collectingRemainingOverage =
        billing.get('collectRemainingOverage') === true;
      if (!customerId || (!active && !collectingRemainingOverage)) continue;

      const periods = await userDoc.ref.collection('usagePeriods').get();
      for (const period of periods.docs) {
        if (period.id >= currentPeriod) continue;
        try {
          if (await collectPeriodOverage(stripe, customerId, period.ref))
            invoicedCount += 1;
        } catch (error) {
          logger.error('Unable to collect overage for usage period', {
            userId: userDoc.id,
            periodKey: period.id,
            error,
          });
        }
      }
    }

    if (usersSnapshot.docs.length < pageSize) return invoicedCount;
    lastUserDoc = usersSnapshot.docs.at(-1);
  }
}
