import {
  ALL_GENERATION_KINDS,
  isGenerationKind,
} from '@shared-types/generation-kind-metadata';
import {
  buildUsagePeriodKey,
  buildUsagePeriodResetAt,
  calculateAgentLoopCredits,
  calculateRemainingCredits,
  resolveLegacySetupQuotaDefaults,
  resolveLivePeriodAllowance,
  resolveMissingFeaturePolicy,
} from '@shared-types/usage-limits';
import type {
  IUsageFeaturePolicies,
  IUsageFeaturePolicy,
  IUsageLimitsSetup,
  IUsagePeriodSummary,
  IUserUsageSummary,
  UsageLimitEventType,
} from '@shared-types/usage-limits';
import type { GenerationKind } from '@shared-types/generation-kind-metadata';
import {
  FieldValue,
  getFirestore,
  type Transaction,
} from 'firebase-admin/firestore';
import * as functions from 'firebase-functions';
import {
  buildPayAsYouGoSummary,
  buildUsageBillingContext,
  getBillingConfig,
  getUserBillingState,
  parseUserBillingState,
} from './billing-state';
import {
  evaluateFeatureAffordability,
  evaluateUsageLimitDecision,
  evaluateWaivedUsageDecision,
  mapJobKindToUsageGenerationKind,
  resolveMaxAffordableQuantity,
  resolveUsageGenerationKind,
  splitReservationForCommit,
} from './usage-limits-logic';
import { UsageLimitError } from './usage-limit-error';
import {
  buildDailySlideDeckUsageSummary,
  buildStorageUsageSummary,
  commitDailySlideDeckReservation,
  refundDailySlideDeckReservation,
  reserveStorageBytesForContext,
  type IUserStorageLimitContext,
  type IUserUsageLimitsContext,
} from './usage-quota-service';
import {
  sumAgentLoopUsageForReservation,
  syncCommittedCreditsToProviderCostRollups,
} from './provider-cost/provider-cost-ledger-service';

export { UsageLimitError } from './usage-limit-error';
export {
  adjustUserStorageUsage,
  releaseUserStorageReservation,
  settleUserStorageReservation,
} from './usage-quota-service';

const USAGE_LIMITS_SETUPS_COLLECTION = 'usageLimitsSetups';
const USER_GROUPS_COLLECTION = 'userGroups';
const USERS_COLLECTION = 'users';

export interface IUsageReservation {
  id: string;
  userId: string;
  userGroupId: string;
  usageLimitsSetupId: string;
  llmSetupId: string;
  generationKind: GenerationKind;
  credits: number;
  includedCredits: number;
  overageCredits: number;
  overageAmountCents: number;
  periodKey: string;
  status: 'pending' | 'committed' | 'refunded';
  createdAt: string;
  /** Set when the action is free (credits are 0) and why. */
  waiver?: IUsageWaiver;
}

/** A free action that still respects feature gates (rate limits are applied by callers). */
export interface IUsageWaiver {
  reason: 'starter_course';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function parseFeaturePolicies(value: unknown): IUsageFeaturePolicies | null {
  if (!isRecord(value)) {
    return null;
  }

  const policies = {} as IUsageFeaturePolicies;
  for (const [kind, policyValue] of Object.entries(value)) {
    // Stored setups may still list retired kinds (e.g. `directoryChat`); skip them.
    if (!isGenerationKind(kind)) {
      continue;
    }
    if (!isRecord(policyValue)) {
      return null;
    }

    const enabled = policyValue.enabled;
    const creditCost = policyValue.creditCost;
    if (
      typeof enabled !== 'boolean' ||
      typeof creditCost !== 'number' ||
      creditCost < 0
    ) {
      return null;
    }

    policies[kind] = { enabled, creditCost };
  }

  for (const kind of ALL_GENERATION_KINDS) {
    if (!policies[kind]) {
      policies[kind] = resolveMissingFeaturePolicy(kind);
    }
  }

  return policies;
}

/** Everything in a stored setup except its feature policies. */
function parseSetupLimits(
  id: string,
  data: FirebaseFirestore.DocumentData,
): Omit<IUsageLimitsSetup, 'featurePolicies'> | null {
  const name = typeof data.name === 'string' ? data.name.trim() : '';
  const monthlyCreditAllowance =
    typeof data.monthlyCreditAllowance === 'number'
      ? data.monthlyCreditAllowance
      : NaN;

  if (
    !name ||
    !Number.isFinite(monthlyCreditAllowance) ||
    monthlyCreditAllowance < 0
  ) {
    return null;
  }

  const legacyDefaults = resolveLegacySetupQuotaDefaults(name);
  const storageLimitBytes =
    typeof data.storageLimitBytes === 'number' &&
    Number.isFinite(data.storageLimitBytes) &&
    Number.isSafeInteger(data.storageLimitBytes) &&
    data.storageLimitBytes >= 0
      ? data.storageLimitBytes
      : legacyDefaults.storageLimitBytes;
  const dailySlideDeckLimit =
    typeof data.dailySlideDeckLimit === 'number' &&
    Number.isFinite(data.dailySlideDeckLimit) &&
    Number.isSafeInteger(data.dailySlideDeckLimit) &&
    data.dailySlideDeckLimit >= 0
      ? data.dailySlideDeckLimit
      : legacyDefaults.dailySlideDeckLimit;

  return {
    id,
    name,
    description:
      typeof data.description === 'string' ? data.description : undefined,
    monthlyCreditAllowance,
    storageLimitBytes,
    dailySlideDeckLimit,
    updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : undefined,
    updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : undefined,
  };
}

function parseUsageLimitsSetup(
  id: string,
  data: FirebaseFirestore.DocumentData,
): IUsageLimitsSetup | null {
  const limits = parseSetupLimits(id, data);
  const featurePolicies = parseFeaturePolicies(data.featurePolicies);
  return limits && featurePolicies ? { ...limits, featurePolicies } : null;
}

function usagePeriodRef(userId: string, periodKey: string) {
  return getFirestore()
    .collection(USERS_COLLECTION)
    .doc(userId)
    .collection('usagePeriods')
    .doc(periodKey);
}

function usageReservationRef(userId: string, reservationId: string) {
  return getFirestore()
    .collection(USERS_COLLECTION)
    .doc(userId)
    .collection('usageReservations')
    .doc(reservationId);
}

function usageEventsCollection(userId: string) {
  return getFirestore()
    .collection(USERS_COLLECTION)
    .doc(userId)
    .collection('usageEvents');
}

const USAGE_SUMMARY_DOC_ID = 'current';

function usageSummaryRef(userId: string) {
  return getFirestore()
    .collection(USERS_COLLECTION)
    .doc(userId)
    .collection('usageSummary')
    .doc(USAGE_SUMMARY_DOC_ID);
}

function readPeriodNumbers(periodData: FirebaseFirestore.DocumentData) {
  return {
    allowance:
      typeof periodData.allowance === 'number' ? periodData.allowance : 0,
    reservedCredits:
      typeof periodData.reservedCredits === 'number'
        ? periodData.reservedCredits
        : 0,
    spentCredits:
      typeof periodData.spentCredits === 'number' ? periodData.spentCredits : 0,
    refundedCredits:
      typeof periodData.refundedCredits === 'number'
        ? periodData.refundedCredits
        : 0,
    reservedOverageCredits:
      typeof periodData.reservedOverageCredits === 'number'
        ? periodData.reservedOverageCredits
        : 0,
    spentOverageCredits:
      typeof periodData.spentOverageCredits === 'number'
        ? periodData.spentOverageCredits
        : 0,
    overageAmountCents:
      typeof periodData.overageAmountCents === 'number'
        ? periodData.overageAmountCents
        : 0,
    reservedOverageAmountCents:
      typeof periodData.reservedOverageAmountCents === 'number'
        ? periodData.reservedOverageAmountCents
        : 0,
    invoicedOverageAmountCents:
      typeof periodData.invoicedOverageAmountCents === 'number'
        ? periodData.invoicedOverageAmountCents
        : 0,
  };
}

async function buildUserUsageSummary(
  context: IUserUsageLimitsContext,
  periodKey: string,
  periodData: FirebaseFirestore.DocumentData,
): Promise<IUserUsageSummary> {
  const allowance = resolveLivePeriodAllowance(
    context.setup.monthlyCreditAllowance,
  );
  const numbers = readPeriodNumbers({ ...periodData, allowance });
  const remainingCredits = calculateRemainingCredits({
    allowance,
    reservedCredits: numbers.reservedCredits,
    spentCredits: numbers.spentCredits,
  });
  const billing = await getUserBillingState(context.userId);
  const billingContext = buildUsageBillingContext(billing, periodData);
  const payAsYouGo = buildPayAsYouGoSummary(billing, periodData);
  const subscription =
    billing.subscriptionStatus && billing.subscriptionStatus !== 'none'
      ? {
          status: billing.subscriptionStatus,
          ...(billing.subscriptionCurrentPeriodEnd
            ? { currentPeriodEnd: billing.subscriptionCurrentPeriodEnd }
            : {}),
          ...(billing.scheduledSubscriptionChange
            ? { scheduledChange: billing.scheduledSubscriptionChange }
            : {}),
        }
      : undefined;
  const storage = await buildStorageUsageSummary(context);
  const dailySlideDecks = await buildDailySlideDeckUsageSummary(context);

  const featureAvailability = ALL_GENERATION_KINDS.flatMap((kind) => {
    const policy = context.setup.featurePolicies[kind];
    if (!policy) {
      return [];
    }
    const affordability = evaluateFeatureAffordability({
      policy,
      remainingIncluded: remainingCredits,
      billing: billingContext,
    });

    return [
      {
        kind,
        enabled: policy.enabled,
        creditCost: policy.creditCost,
        affordable: affordability.affordable,
        usesOverage: affordability.usesOverage,
      },
    ];
  });

  return {
    periodKey,
    allowance,
    reservedCredits: numbers.reservedCredits,
    spentCredits: numbers.spentCredits,
    refundedCredits: numbers.refundedCredits,
    remainingCredits,
    reservedOverageCredits: numbers.reservedOverageCredits,
    spentOverageCredits: numbers.spentOverageCredits,
    overageAmountCents: numbers.overageAmountCents,
    resetAt: buildUsagePeriodResetAt(periodKey),
    usageLimitsSetupId: context.setup.id,
    usageLimitsSetupName: context.setup.name,
    featureAvailability,
    payAsYouGo,
    ...(subscription ? { subscription } : {}),
    storage,
    dailySlideDecks,
  };
}

async function writeUsageSummaryDocument(
  userId: string,
  summary: IUserUsageSummary,
): Promise<void> {
  await usageSummaryRef(userId).set({
    ...summary,
    updatedAt: new Date().toISOString(),
  });
}

async function persistLivePeriodLimits(
  userId: string,
  periodKey: string,
  summary: IUserUsageSummary,
  periodData: FirebaseFirestore.DocumentData,
): Promise<void> {
  if (
    periodData.allowance === summary.allowance &&
    periodData.usageLimitsSetupId === summary.usageLimitsSetupId
  ) {
    return;
  }

  await usagePeriodRef(userId, periodKey).set(
    {
      periodKey,
      allowance: summary.allowance,
      usageLimitsSetupId: summary.usageLimitsSetupId,
      updatedAt: new Date().toISOString(),
    },
    { merge: true },
  );
}

async function syncUsageSummaryDocument(
  userId: string,
): Promise<IUserUsageSummary> {
  const context = await resolveUserUsageContext(userId);
  const periodKey = buildUsagePeriodKey();
  const periodSnapshot = await usagePeriodRef(userId, periodKey).get();
  const periodData = periodSnapshot.data() ?? {};
  const summary = await buildUserUsageSummary(context, periodKey, periodData);
  await persistLivePeriodLimits(userId, periodKey, summary, periodData);
  await writeUsageSummaryDocument(userId, summary);
  return summary;
}

async function readAssignedSetup(userId: string) {
  const userSnapshot = await getFirestore()
    .collection(USERS_COLLECTION)
    .doc(userId)
    .get();
  const userGroupId =
    typeof userSnapshot.data()?.userGroupId === 'string'
      ? userSnapshot.data()?.userGroupId.trim()
      : '';

  if (!userGroupId) {
    throw new UsageLimitError(
      'User group is not assigned.',
      'USER_GROUP_NOT_ASSIGNED',
    );
  }

  const groupSnapshot = await getFirestore()
    .collection(USER_GROUPS_COLLECTION)
    .doc(userGroupId)
    .get();

  if (!groupSnapshot.exists) {
    throw new UsageLimitError('User group not found.', 'USER_GROUP_NOT_FOUND');
  }

  const groupData = groupSnapshot.data() ?? {};
  const llmSetupId =
    typeof groupData.llmSetupId === 'string' ? groupData.llmSetupId.trim() : '';
  const usageLimitsSetupId =
    typeof groupData.usageLimitsSetupId === 'string'
      ? groupData.usageLimitsSetupId.trim()
      : '';

  if (!usageLimitsSetupId) {
    throw new UsageLimitError(
      'Usage limits setup is not assigned to this user group.',
      'USAGE_LIMITS_SETUP_NOT_FOUND',
    );
  }

  const setupSnapshot = await getFirestore()
    .collection(USAGE_LIMITS_SETUPS_COLLECTION)
    .doc(usageLimitsSetupId)
    .get();

  if (!setupSnapshot.exists) {
    throw new UsageLimitError(
      'Usage limits setup not found.',
      'USAGE_LIMITS_SETUP_NOT_FOUND',
    );
  }

  return {
    userGroupId,
    llmSetupId,
    setupId: setupSnapshot.id,
    setupData: setupSnapshot.data() ?? {},
  };
}

function invalidSetupError(): UsageLimitError {
  return new UsageLimitError(
    'Usage limits setup data is invalid.',
    'USAGE_LIMITS_SETUP_NOT_FOUND',
  );
}

async function resolveUserUsageContext(
  userId: string,
): Promise<IUserUsageLimitsContext> {
  const { userGroupId, llmSetupId, setupId, setupData } =
    await readAssignedSetup(userId);
  const setup = parseUsageLimitsSetup(setupId, setupData);
  if (!setup) {
    throw invalidSetupError();
  }

  return {
    userId,
    userGroupId,
    llmSetupId,
    setup,
  };
}

/**
 * The user's plan limits without its feature policies. Many functions store
 * files but never check features. Reading the policies here would put the feature
 * list in their bundles and redeploy them all whenever a feature is added.
 */
async function resolveUserStorageLimitContext(
  userId: string,
): Promise<IUserStorageLimitContext> {
  const { setupId, setupData } = await readAssignedSetup(userId);
  const setup = parseSetupLimits(setupId, setupData);
  if (!setup) {
    throw invalidSetupError();
  }

  return { userId, setup };
}

async function appendUsageEvent(params: {
  userId: string;
  type: UsageLimitEventType;
  userGroupId: string;
  usageLimitsSetupId: string;
  llmSetupId?: string;
  generationKind: string;
  credits: number;
  includedCredits?: number;
  overageCredits?: number;
  overageAmountCents?: number;
  periodKey: string;
  reservationId?: string;
}): Promise<void> {
  const now = new Date().toISOString();
  await usageEventsCollection(params.userId).add({
    type: params.type,
    userId: params.userId,
    userGroupId: params.userGroupId,
    usageLimitsSetupId: params.usageLimitsSetupId,
    llmSetupId: params.llmSetupId,
    generationKind: params.generationKind,
    credits: params.credits,
    includedCredits: params.includedCredits,
    overageCredits: params.overageCredits,
    overageAmountCents: params.overageAmountCents,
    periodKey: params.periodKey,
    reservationId: params.reservationId,
    createdAt: now,
  });
}

/**
 * A zero-credit reservation for a free action. It is still refused when the
 * feature is off on the plan, and it settles like any other reservation (with
 * 0 credits), so callers need no special path.
 */
async function reserveWaivedUsage(params: {
  userId: string;
  generationKind: GenerationKind;
  policy: IUsageFeaturePolicy;
  context: Awaited<ReturnType<typeof resolveUserUsageContext>>;
  waiver: IUsageWaiver;
}): Promise<IUsageReservation> {
  const { context, generationKind } = params;
  const decision = evaluateWaivedUsageDecision(params.policy);
  if (decision.allowed === false) {
    throw new UsageLimitError(decision.message, decision.code, {
      generationKind,
    });
  }

  const periodKey = buildUsagePeriodKey();
  const reservationId = getFirestore().collection(USERS_COLLECTION).doc().id;
  const now = new Date().toISOString();
  const reservation: IUsageReservation = {
    id: reservationId,
    userId: params.userId,
    userGroupId: context.userGroupId,
    usageLimitsSetupId: context.setup.id,
    llmSetupId: context.llmSetupId,
    generationKind,
    credits: 0,
    includedCredits: 0,
    overageCredits: 0,
    overageAmountCents: 0,
    periodKey,
    status: 'pending',
    createdAt: now,
    waiver: params.waiver,
  };
  await usageReservationRef(params.userId, reservationId).set({
    ...reservation,
    waiver: { reason: params.waiver.reason, credits: decision.creditsWaived },
  });
  return reservation;
}

export async function reserveUsageCredits(params: {
  userId: string;
  generationKind: GenerationKind | string;
  quantity?: number;
  maxCredits?: number;
  /** Make this action free; feature gates still apply. */
  waiver?: IUsageWaiver;
  onReserve?: (
    transaction: Transaction,
    reservationId: string,
  ) => Promise<void>;
}): Promise<IUsageReservation> {
  const generationKind = resolveUsageGenerationKind(params.generationKind);
  const context = await resolveUserUsageContext(params.userId);
  const policy = context.setup.featurePolicies[generationKind];
  if (!policy) {
    throw new UsageLimitError(
      `No usage policy configured for ${generationKind}.`,
      'FEATURE_DISABLED',
      { generationKind },
    );
  }

  if (params.waiver) {
    return reserveWaivedUsage({
      userId: params.userId,
      generationKind,
      policy,
      context,
      waiver: params.waiver,
    });
  }

  const periodKey = buildUsagePeriodKey();
  const periodRef = usagePeriodRef(params.userId, periodKey);
  const billingStateDocRef = getFirestore()
    .collection(USERS_COLLECTION)
    .doc(params.userId)
    .collection('billing')
    .doc('current');
  const reservationId = getFirestore().collection(USERS_COLLECTION).doc().id;
  const reservationDocRef = usageReservationRef(params.userId, reservationId);
  const billingConfig = await getBillingConfig();

  const reservation = await getFirestore().runTransaction(
    async (transaction) => {
      const periodSnapshot = await transaction.get(periodRef);
      const billingSnapshot = await transaction.get(billingStateDocRef);
      const periodData = periodSnapshot.data() ?? {};
      const allowance = resolveLivePeriodAllowance(
        context.setup.monthlyCreditAllowance,
      );
      const numbers = readPeriodNumbers({ ...periodData, allowance });
      const billingState = parseUserBillingState(billingSnapshot.data(), {
        defaultPricePerCreditCents: billingConfig.pricePerCreditCents,
      });
      const billing = buildUsageBillingContext(billingState, periodData);

      let quantity = params.quantity;
      if (params.maxCredits !== undefined) {
        const affordableQuantity = resolveMaxAffordableQuantity({
          policy,
          period: {
            allowance,
            reservedCredits: numbers.reservedCredits,
            spentCredits: numbers.spentCredits,
            refundedCredits: numbers.refundedCredits,
            reservedOverageCredits: numbers.reservedOverageCredits,
            spentOverageCredits: numbers.spentOverageCredits,
            overageAmountCents: numbers.overageAmountCents,
            reservedOverageAmountCents: numbers.reservedOverageAmountCents,
          },
          billing,
          maxCredits: params.maxCredits,
        });
        quantity = affordableQuantity < 1 ? 1 : affordableQuantity;
      }

      const decision = evaluateUsageLimitDecision({
        policy,
        period: {
          allowance,
          reservedCredits: numbers.reservedCredits,
          spentCredits: numbers.spentCredits,
          refundedCredits: numbers.refundedCredits,
          reservedOverageCredits: numbers.reservedOverageCredits,
          spentOverageCredits: numbers.spentOverageCredits,
          overageAmountCents: numbers.overageAmountCents,
          reservedOverageAmountCents: numbers.reservedOverageAmountCents,
        },
        billing,
        quantity,
      });

      if (decision.allowed === false) {
        throw new UsageLimitError(decision.message, decision.code, {
          generationKind,
          remainingCredits: decision.remainingCredits,
          resetAt: buildUsagePeriodResetAt(periodKey),
          creditCost: decision.credits,
        });
      }

      const now = new Date().toISOString();
      await params.onReserve?.(transaction, reservationId);
      transaction.set(
        periodRef,
        {
          periodKey,
          allowance,
          usageLimitsSetupId: context.setup.id,
          reservedCredits: numbers.reservedCredits + decision.includedCredits,
          spentCredits: numbers.spentCredits,
          refundedCredits: numbers.refundedCredits,
          reservedOverageCredits:
            numbers.reservedOverageCredits + decision.overageCredits,
          spentOverageCredits: numbers.spentOverageCredits,
          overageAmountCents: numbers.overageAmountCents,
          reservedOverageAmountCents:
            numbers.reservedOverageAmountCents + decision.overageAmountCents,
          invoicedOverageAmountCents: numbers.invoicedOverageAmountCents,
          blockedCount: FieldValue.increment(0),
          updatedAt: now,
        },
        { merge: true },
      );

      transaction.set(reservationDocRef, {
        id: reservationId,
        userId: params.userId,
        userGroupId: context.userGroupId,
        usageLimitsSetupId: context.setup.id,
        llmSetupId: context.llmSetupId,
        generationKind,
        credits: decision.credits,
        includedCredits: decision.includedCredits,
        overageCredits: decision.overageCredits,
        overageAmountCents: decision.overageAmountCents,
        periodKey,
        status: 'pending',
        createdAt: now,
      });

      return {
        id: reservationId,
        userId: params.userId,
        userGroupId: context.userGroupId,
        usageLimitsSetupId: context.setup.id,
        llmSetupId: context.llmSetupId,
        generationKind,
        credits: decision.credits,
        includedCredits: decision.includedCredits,
        overageCredits: decision.overageCredits,
        overageAmountCents: decision.overageAmountCents,
        periodKey,
        status: 'pending' as const,
        createdAt: now,
      };
    },
  );

  // The hold is committed. The event log and summary are secondary: if they
  // fail, the caller must still get the reservation id, or it could never
  // settle or refund the hold.
  try {
    await appendUsageEvent({
      userId: params.userId,
      type: reservation.overageCredits > 0 ? 'overage_reserve' : 'reserve',
      userGroupId: context.userGroupId,
      usageLimitsSetupId: context.setup.id,
      llmSetupId: context.llmSetupId,
      generationKind,
      credits: reservation.credits,
      includedCredits: reservation.includedCredits,
      overageCredits: reservation.overageCredits,
      overageAmountCents: reservation.overageAmountCents,
      periodKey: reservation.periodKey,
      reservationId: reservation.id,
    });
    await syncUsageSummaryDocument(params.userId);
  } catch (error) {
    functions.logger.error(
      'Usage reservation bookkeeping failed after commit',
      {
        userId: params.userId,
        reservationId: reservation.id,
        generationKind,
        message: error instanceof Error ? error.message : String(error),
      },
    );
  }

  return reservation;
}

export async function commitUsageReservation(
  userId: string,
  reservationId: string,
): Promise<void> {
  const reservationRef = usageReservationRef(userId, reservationId);

  const settled = await getFirestore().runTransaction(async (transaction) => {
    const reservationSnapshot = await transaction.get(reservationRef);
    if (!reservationSnapshot.exists) {
      throw new UsageLimitError(
        'Usage reservation not found.',
        'RESERVATION_NOT_FOUND',
      );
    }

    const reservationData = reservationSnapshot.data() ?? {};
    const status = reservationData.status;
    if (status === 'committed' || status === 'refunded') {
      return null;
    }

    if (status !== 'pending') {
      throw new UsageLimitError(
        'Usage reservation is invalid.',
        'RESERVATION_NOT_FOUND',
      );
    }

    const credits =
      typeof reservationData.credits === 'number' ? reservationData.credits : 0;
    const includedCredits =
      typeof reservationData.includedCredits === 'number'
        ? reservationData.includedCredits
        : credits;
    const overageCredits =
      typeof reservationData.overageCredits === 'number'
        ? reservationData.overageCredits
        : 0;
    const overageAmountCents =
      typeof reservationData.overageAmountCents === 'number'
        ? reservationData.overageAmountCents
        : 0;
    const periodKey =
      typeof reservationData.periodKey === 'string'
        ? reservationData.periodKey
        : buildUsagePeriodKey();
    const periodRef = usagePeriodRef(userId, periodKey);
    const periodSnapshot = await transaction.get(periodRef);
    const periodData = periodSnapshot.data() ?? {};
    const numbers = readPeriodNumbers(periodData);

    transaction.set(
      periodRef,
      {
        reservedCredits: Math.max(0, numbers.reservedCredits - includedCredits),
        spentCredits: numbers.spentCredits + includedCredits,
        reservedOverageCredits: Math.max(
          0,
          numbers.reservedOverageCredits - overageCredits,
        ),
        spentOverageCredits: numbers.spentOverageCredits + overageCredits,
        overageAmountCents: numbers.overageAmountCents + overageAmountCents,
        reservedOverageAmountCents: Math.max(
          0,
          numbers.reservedOverageAmountCents - overageAmountCents,
        ),
        updatedAt: new Date().toISOString(),
      },
      { merge: true },
    );

    transaction.set(
      reservationRef,
      {
        status: 'committed',
        settledAt: new Date().toISOString(),
      },
      { merge: true },
    );

    return {
      userGroupId:
        typeof reservationData.userGroupId === 'string'
          ? reservationData.userGroupId
          : '',
      usageLimitsSetupId:
        typeof reservationData.usageLimitsSetupId === 'string'
          ? reservationData.usageLimitsSetupId
          : '',
      llmSetupId:
        typeof reservationData.llmSetupId === 'string'
          ? reservationData.llmSetupId
          : undefined,
      // Kept as stored: reservations made before a kind was retired still settle.
      generationKind:
        typeof reservationData.generationKind === 'string'
          ? reservationData.generationKind
          : '',
      credits,
      includedCredits,
      overageCredits,
      overageAmountCents,
      periodKey,
    };
  });

  if (!settled) {
    return;
  }

  await appendUsageEvent({
    userId,
    type: settled.overageCredits > 0 ? 'overage_commit' : 'commit',
    userGroupId: settled.userGroupId,
    usageLimitsSetupId: settled.usageLimitsSetupId,
    llmSetupId: settled.llmSetupId,
    generationKind: settled.generationKind,
    credits: settled.credits,
    includedCredits: settled.includedCredits,
    overageCredits: settled.overageCredits,
    overageAmountCents: settled.overageAmountCents,
    periodKey: settled.periodKey,
    reservationId,
  });

  await syncUsageSummaryDocument(userId);

  const periodSnapshot = await usagePeriodRef(userId, settled.periodKey).get();
  const periodData = periodSnapshot.data() ?? {};
  const periodNumbers = readPeriodNumbers(periodData);
  const committedCredits =
    periodNumbers.spentCredits + periodNumbers.spentOverageCredits;
  await syncCommittedCreditsToProviderCostRollups({
    userId,
    periodKey: settled.periodKey,
    committedCredits,
  }).catch((error) => {
    functions.logger.warn(
      'Failed to sync committed credits to provider cost rollup',
      {
        userId,
        periodKey: settled.periodKey,
        error: error instanceof Error ? error.message : String(error),
      },
    );
  });
}

export async function refundUsageReservation(
  userId: string,
  reservationId: string,
): Promise<void> {
  const finalizeRefund = await getFirestore().runTransaction((transaction) =>
    stageUsageReservationRefund(transaction, userId, reservationId),
  );
  await finalizeRefund?.();
}

// Return the bookkeeping to run after the caller's transaction commits.
export async function stageUsageReservationRefund(
  transaction: Transaction,
  userId: string,
  reservationId: string,
): Promise<(() => Promise<void>) | undefined> {
  const reservationRef = usageReservationRef(userId, reservationId);
  const reservationSnapshot = await transaction.get(reservationRef);
  if (!reservationSnapshot.exists) {
    throw new UsageLimitError(
      'Usage reservation not found.',
      'RESERVATION_NOT_FOUND',
    );
  }

  const reservationData = reservationSnapshot.data() ?? {};
  const status = reservationData.status;
  if (status === 'refunded' || status === 'committed') {
    return;
  }

  if (status !== 'pending') {
    throw new UsageLimitError(
      'Usage reservation is invalid.',
      'RESERVATION_NOT_FOUND',
    );
  }

  const credits =
    typeof reservationData.credits === 'number' ? reservationData.credits : 0;
  const includedCredits =
    typeof reservationData.includedCredits === 'number'
      ? reservationData.includedCredits
      : credits;
  const overageCredits =
    typeof reservationData.overageCredits === 'number'
      ? reservationData.overageCredits
      : 0;
  const overageAmountCents =
    typeof reservationData.overageAmountCents === 'number'
      ? reservationData.overageAmountCents
      : 0;
  const periodKey =
    typeof reservationData.periodKey === 'string'
      ? reservationData.periodKey
      : buildUsagePeriodKey();
  const periodRef = usagePeriodRef(userId, periodKey);
  const periodSnapshot = await transaction.get(periodRef);
  const periodData = periodSnapshot.data() ?? {};
  const numbers = readPeriodNumbers(periodData);

  transaction.set(
    periodRef,
    {
      reservedCredits: Math.max(0, numbers.reservedCredits - includedCredits),
      refundedCredits: numbers.refundedCredits + includedCredits,
      reservedOverageCredits: Math.max(
        0,
        numbers.reservedOverageCredits - overageCredits,
      ),
      reservedOverageAmountCents: Math.max(
        0,
        numbers.reservedOverageAmountCents - overageAmountCents,
      ),
      updatedAt: new Date().toISOString(),
    },
    { merge: true },
  );

  transaction.set(
    reservationRef,
    {
      status: 'refunded',
      settledAt: new Date().toISOString(),
    },
    { merge: true },
  );

  const settled = {
    userGroupId:
      typeof reservationData.userGroupId === 'string'
        ? reservationData.userGroupId
        : '',
    usageLimitsSetupId:
      typeof reservationData.usageLimitsSetupId === 'string'
        ? reservationData.usageLimitsSetupId
        : '',
    llmSetupId:
      typeof reservationData.llmSetupId === 'string'
        ? reservationData.llmSetupId
        : undefined,
    // Kept as stored: reservations made before a kind was retired still settle.
    generationKind:
      typeof reservationData.generationKind === 'string'
        ? reservationData.generationKind
        : '',
    credits,
    includedCredits,
    overageCredits,
    overageAmountCents,
    periodKey,
  };

  return async () => {
    await appendUsageEvent({
      userId,
      type: settled.overageCredits > 0 ? 'overage_refund' : 'refund',
      userGroupId: settled.userGroupId,
      usageLimitsSetupId: settled.usageLimitsSetupId,
      llmSetupId: settled.llmSetupId,
      generationKind: settled.generationKind,
      credits: settled.credits,
      includedCredits: settled.includedCredits,
      overageCredits: settled.overageCredits,
      overageAmountCents: settled.overageAmountCents,
      periodKey: settled.periodKey,
      reservationId,
    });

    await syncUsageSummaryDocument(userId);
  };
}

export async function settleUsageReservationToCredits(
  userId: string,
  reservationId: string,
  creditsToCommit: number,
): Promise<void> {
  const requested = Number.isFinite(creditsToCommit)
    ? Math.max(0, Math.floor(creditsToCommit))
    : 0;

  const reservationRef = usageReservationRef(userId, reservationId);
  const preview = await reservationRef.get();
  if (!preview.exists) {
    throw new UsageLimitError(
      'Usage reservation not found.',
      'RESERVATION_NOT_FOUND',
    );
  }

  const previewData = preview.data() ?? {};
  const reservedCredits =
    typeof previewData.credits === 'number' ? previewData.credits : 0;
  if (requested <= 0) {
    await refundUsageReservation(userId, reservationId);
    return;
  }
  if (requested >= reservedCredits) {
    await commitUsageReservation(userId, reservationId);
    return;
  }

  const settled = await getFirestore().runTransaction(async (transaction) => {
    const reservationSnapshot = await transaction.get(reservationRef);
    if (!reservationSnapshot.exists) {
      throw new UsageLimitError(
        'Usage reservation not found.',
        'RESERVATION_NOT_FOUND',
      );
    }

    const reservationData = reservationSnapshot.data() ?? {};
    const status = reservationData.status;
    if (status === 'committed' || status === 'refunded') {
      return null;
    }
    if (status !== 'pending') {
      throw new UsageLimitError(
        'Usage reservation is invalid.',
        'RESERVATION_NOT_FOUND',
      );
    }

    const credits =
      typeof reservationData.credits === 'number' ? reservationData.credits : 0;
    const includedCredits =
      typeof reservationData.includedCredits === 'number'
        ? reservationData.includedCredits
        : credits;
    const overageCredits =
      typeof reservationData.overageCredits === 'number'
        ? reservationData.overageCredits
        : 0;
    const overageAmountCents =
      typeof reservationData.overageAmountCents === 'number'
        ? reservationData.overageAmountCents
        : 0;
    const split = splitReservationForCommit({
      reservedCredits: credits,
      includedCredits,
      overageCredits,
      overageAmountCents,
      creditsToCommit: requested,
    });

    if (split.commitCredits <= 0) {
      return { kind: 'refund' as const };
    }
    if (split.commitCredits >= credits) {
      return { kind: 'commit' as const };
    }

    const periodKey =
      typeof reservationData.periodKey === 'string'
        ? reservationData.periodKey
        : buildUsagePeriodKey();
    const periodRef = usagePeriodRef(userId, periodKey);
    const periodSnapshot = await transaction.get(periodRef);
    const periodData = periodSnapshot.data() ?? {};
    const numbers = readPeriodNumbers(periodData);
    const now = new Date().toISOString();

    transaction.set(
      periodRef,
      {
        reservedCredits: Math.max(0, numbers.reservedCredits - includedCredits),
        spentCredits: numbers.spentCredits + split.commitIncludedCredits,
        refundedCredits: numbers.refundedCredits + split.unusedIncludedCredits,
        reservedOverageCredits: Math.max(
          0,
          numbers.reservedOverageCredits - overageCredits,
        ),
        spentOverageCredits:
          numbers.spentOverageCredits + split.commitOverageCredits,
        overageAmountCents:
          numbers.overageAmountCents + split.commitOverageAmountCents,
        reservedOverageAmountCents: Math.max(
          0,
          numbers.reservedOverageAmountCents - overageAmountCents,
        ),
        updatedAt: now,
      },
      { merge: true },
    );

    transaction.set(
      reservationRef,
      {
        credits: split.commitCredits,
        includedCredits: split.commitIncludedCredits,
        overageCredits: split.commitOverageCredits,
        overageAmountCents: split.commitOverageAmountCents,
        trueUpFromCredits: credits,
        status: 'committed',
        settledAt: now,
      },
      { merge: true },
    );

    return {
      kind: 'partial' as const,
      userGroupId:
        typeof reservationData.userGroupId === 'string'
          ? reservationData.userGroupId
          : '',
      usageLimitsSetupId:
        typeof reservationData.usageLimitsSetupId === 'string'
          ? reservationData.usageLimitsSetupId
          : '',
      llmSetupId:
        typeof reservationData.llmSetupId === 'string'
          ? reservationData.llmSetupId
          : undefined,
      // Kept as stored: reservations made before a kind was retired still settle.
      generationKind:
        typeof reservationData.generationKind === 'string'
          ? reservationData.generationKind
          : '',
      periodKey,
      split,
    };
  });

  if (!settled) {
    return;
  }
  if (settled.kind === 'refund') {
    await refundUsageReservation(userId, reservationId);
    return;
  }
  if (settled.kind === 'commit') {
    await commitUsageReservation(userId, reservationId);
    return;
  }

  const unusedCredits =
    settled.split.unusedIncludedCredits + settled.split.unusedOverageCredits;
  if (unusedCredits > 0) {
    await appendUsageEvent({
      userId,
      type:
        settled.split.unusedOverageCredits > 0 ? 'overage_refund' : 'refund',
      userGroupId: settled.userGroupId,
      usageLimitsSetupId: settled.usageLimitsSetupId,
      llmSetupId: settled.llmSetupId,
      generationKind: settled.generationKind,
      credits: unusedCredits,
      includedCredits: settled.split.unusedIncludedCredits,
      overageCredits: settled.split.unusedOverageCredits,
      overageAmountCents: settled.split.unusedOverageAmountCents,
      periodKey: settled.periodKey,
      reservationId,
    });
  }

  await appendUsageEvent({
    userId,
    type: settled.split.commitOverageCredits > 0 ? 'overage_commit' : 'commit',
    userGroupId: settled.userGroupId,
    usageLimitsSetupId: settled.usageLimitsSetupId,
    llmSetupId: settled.llmSetupId,
    generationKind: settled.generationKind,
    credits: settled.split.commitCredits,
    includedCredits: settled.split.commitIncludedCredits,
    overageCredits: settled.split.commitOverageCredits,
    overageAmountCents: settled.split.commitOverageAmountCents,
    periodKey: settled.periodKey,
    reservationId,
  });

  await syncUsageSummaryDocument(userId);

  const periodSnapshot = await usagePeriodRef(userId, settled.periodKey).get();
  const periodData = periodSnapshot.data() ?? {};
  const periodNumbers = readPeriodNumbers(periodData);
  const committedCredits =
    periodNumbers.spentCredits + periodNumbers.spentOverageCredits;
  await syncCommittedCreditsToProviderCostRollups({
    userId,
    periodKey: settled.periodKey,
    committedCredits,
  }).catch((error) => {
    functions.logger.warn(
      'Failed to sync committed credits to provider cost rollup',
      {
        userId,
        periodKey: settled.periodKey,
        error: error instanceof Error ? error.message : String(error),
      },
    );
  });
}

export async function settleAgentLoopUsageReservation(
  userId: string,
  reservationId: string,
): Promise<void> {
  const reservationSnapshot = await usageReservationRef(
    userId,
    reservationId,
  ).get();
  if (!reservationSnapshot.exists) {
    throw new UsageLimitError(
      'Usage reservation not found.',
      'RESERVATION_NOT_FOUND',
    );
  }

  const reservationData = reservationSnapshot.data() ?? {};
  const status = reservationData.status;
  if (status === 'committed' || status === 'refunded') {
    return;
  }

  const reservedCredits =
    typeof reservationData.credits === 'number' ? reservationData.credits : 0;
  const totals = await sumAgentLoopUsageForReservation(userId, reservationId);
  const billingConfig = await getBillingConfig();
  const creditsToCommit = calculateAgentLoopCredits({
    knownCostUsd: totals.knownCostUsd,
    unknownCallCount: totals.unknownCallCount,
    pricePerCreditCents: billingConfig.pricePerCreditCents,
    reservedCredits,
    billableEventCount: totals.billableEventCount,
  });

  await settleUsageReservationToCredits(userId, reservationId, creditsToCommit);
}

export async function getUserUsageSummary(
  userId: string,
): Promise<IUserUsageSummary> {
  return syncUsageSummaryDocument(userId);
}

export async function listRecentUsageEvents(
  userId: string,
  limit = 20,
): Promise<Array<Record<string, unknown>>> {
  const snapshot = await usageEventsCollection(userId)
    .orderBy('createdAt', 'desc')
    .limit(limit)
    .get();

  return snapshot.docs.map((doc) => ({
    id: doc.id,
    ...doc.data(),
  }));
}

export async function getUsagePeriodSummary(
  userId: string,
): Promise<IUsagePeriodSummary> {
  const summary = await getUserUsageSummary(userId);
  return {
    periodKey: summary.periodKey,
    allowance: summary.allowance,
    reservedCredits: summary.reservedCredits,
    spentCredits: summary.spentCredits,
    refundedCredits: summary.refundedCredits,
    remainingCredits: summary.remainingCredits,
    reservedOverageCredits: summary.reservedOverageCredits,
    spentOverageCredits: summary.spentOverageCredits,
    overageAmountCents: summary.overageAmountCents,
    resetAt: summary.resetAt,
    usageLimitsSetupId: summary.usageLimitsSetupId,
    usageLimitsSetupName: summary.usageLimitsSetupName,
  };
}

export async function resolveUserUsageLimitsContext(
  userId: string,
): Promise<IUserUsageLimitsContext> {
  return resolveUserUsageContext(userId);
}

/**
 * Atomically reserves storage capacity by increasing usedBytes under the setup limit.
 * Call settleUserStorageReservation after a successful write, or
 * releaseUserStorageReservation if the write fails.
 */
export async function reserveUserStorageBytes(
  userId: string,
  requestedBytes: number,
): Promise<void> {
  if (!Number.isFinite(requestedBytes) || requestedBytes <= 0) {
    return;
  }

  const context = await resolveUserStorageLimitContext(userId);
  await reserveStorageBytesForContext(context, requestedBytes);
}

export async function assertUserStorageQuotaAvailable(
  userId: string,
  requestedBytes: number,
): Promise<void> {
  await reserveUserStorageBytes(userId, requestedBytes);
}

export async function settleJobUsageReservation(params: {
  userId: string;
  reservationId?: string;
  succeeded: boolean;
  dailySlideDeckReservationId?: string;
}): Promise<void> {
  if (params.dailySlideDeckReservationId) {
    if (params.succeeded) {
      await commitDailySlideDeckReservation(
        params.userId,
        params.dailySlideDeckReservationId,
      );
    } else {
      await refundDailySlideDeckReservation(
        params.userId,
        params.dailySlideDeckReservationId,
      );
    }
  }

  if (params.reservationId) {
    if (params.succeeded) {
      await commitUsageReservation(params.userId, params.reservationId);
    } else {
      await refundUsageReservation(params.userId, params.reservationId);
    }
    return;
  }

  if (params.dailySlideDeckReservationId) {
    await syncUsageSummaryDocument(params.userId);
  }
}

export { mapJobKindToUsageGenerationKind, resolveUsageGenerationKind };