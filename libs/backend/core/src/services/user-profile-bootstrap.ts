import type { IUserProfile } from '@shared-types';
import type { UserOnboarding } from '@shared-types/onboarding';
import { DEFAULT_PAYG_MONTHLY_CAP_CENTS, DEFAULT_PRICE_PER_CREDIT_CENTS } from '@shared-types/billing';
import { parseUserOnboarding, USER_ONBOARDING_VERSION } from '@shared-types/onboarding';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions/v2';
import { getUserUsageSummary } from '@study-forge/backend-billing/usage-limits-service';
import { billingStateRef } from '@study-forge/backend-billing/billing-state';
import { decideOnboardingInit, serializeUserOnboarding } from './user-onboarding-logic';
import { FirestorePaths } from '../lib/firestore-paths';

const USER_GROUPS_COLLECTION = 'userGroups';

function isDefaultRegistrationGroup(data: FirebaseFirestore.DocumentData): boolean {
  return data.isDefaultRegistrationGroup === true;
}

async function resolveDefaultRegistrationGroupId(): Promise<string> {
  const snapshot = await getFirestore()
    .collection(USER_GROUPS_COLLECTION)
    .where('isDefaultRegistrationGroup', '==', true)
    .limit(2)
    .get();

  if (snapshot.empty) {
    throw new Error('Default registration user group is not configured.');
  }

  if (snapshot.size > 1) {
    throw new Error('More than one default registration user group is configured.');
  }

  const group = snapshot.docs[0];
  if (!group || !isDefaultRegistrationGroup(group.data())) {
    throw new Error('Default registration user group is invalid.');
  }

  return group.id;
}

function parseUserProfile(
  uid: string,
  data: FirebaseFirestore.DocumentData,
): IUserProfile {
  return {
    uid,
    email: typeof data.email === 'string' ? data.email : undefined,
    displayName:
      typeof data.displayName === 'string' ? data.displayName : undefined,
    createdAt: typeof data.createdAt === 'string' ? data.createdAt : undefined,
    updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : undefined,
    userGroupId:
      typeof data.userGroupId === 'string' ? data.userGroupId : undefined,
    emailVerificationExempt: data.emailVerificationExempt === true,
    onboarding: parseUserOnboarding(data.onboarding),
  };
}

/** When the Firebase Auth account was created, or undefined if unknown. */
async function readAuthCreatedAtMs(userId: string): Promise<number | undefined> {
  try {
    const user = await getAuth().getUser(userId);
    const createdAt = Date.parse(user.metadata.creationTime);
    return Number.isFinite(createdAt) ? createdAt : undefined;
  } catch (error) {
    logger.warn('Could not read Auth account creation time', {
      userId,
      message: error instanceof Error ? error.message : String(error),
    });
    return undefined;
  }
}

export async function bootstrapUserProfile(params: {
  userId: string;
  email?: string;
  displayName?: string;
}): Promise<IUserProfile> {
  const userRef = FirestorePaths.user(params.userId);
  const existingSnapshot = await userRef.get();
  const existing = existingSnapshot.data() ?? {};
  const now = new Date().toISOString();
  const userGroupId =
    typeof existing.userGroupId === 'string' && existing.userGroupId.trim()
      ? existing.userGroupId.trim()
      : await resolveDefaultRegistrationGroupId();

  const email =
    typeof params.email === 'string' && params.email.trim()
      ? params.email.trim()
      : typeof existing.email === 'string' && existing.email.trim()
        ? existing.email.trim()
        : undefined;
  const displayName =
    typeof params.displayName === 'string' && params.displayName.trim()
      ? params.displayName.trim()
      : typeof existing.displayName === 'string' && existing.displayName.trim()
        ? existing.displayName.trim()
        : undefined;

  // Bootstrap runs on every sign-in. Only a profile created right now, on a
  // recent Auth account, starts onboarding; existing accounts never see it.
  const authCreatedAtMs = existingSnapshot.exists
    ? undefined
    : await readAuthCreatedAtMs(params.userId);

  await getFirestore().runTransaction(async (transaction) => {
    const snapshot = await transaction.get(userRef);
    const current = snapshot.data() ?? {};
    const startOnboarding = decideOnboardingInit({
      profileExists: snapshot.exists,
      authCreatedAtMs,
      nowMs: Date.parse(now),
    });
    const onboarding: UserOnboarding | undefined = startOnboarding
      ? {
          version: USER_ONBOARDING_VERSION,
          status: 'pending',
          createdAt: now,
          starter: { turnsUsed: 0, documentsUsed: 0, documentIds: [], retriesUsed: 0 },
        }
      : undefined;

    transaction.set(
      userRef,
      {
        uid: params.userId,
        ...(email ? { email } : {}),
        ...(displayName ? { displayName } : {}),
        userGroupId,
        emailVerificationExempt: current.emailVerificationExempt === true,
        createdAt:
          typeof current.createdAt === 'string' && current.createdAt.trim()
            ? current.createdAt
            : now,
        updatedAt: now,
        ...(onboarding ? { onboarding: serializeUserOnboarding(onboarding) } : {}),
      },
      { merge: true },
    );
  });

  const billingRef = billingStateRef(params.userId);
  await getFirestore().runTransaction(async (transaction) => {
    const billingSnapshot = await transaction.get(billingRef);
    if (billingSnapshot.exists) {
      return;
    }

    transaction.set(billingRef, {
      payAsYouGoEnabled: false,
      monthlyCapCents: DEFAULT_PAYG_MONTHLY_CAP_CENTS,
      pricePerCreditCents: DEFAULT_PRICE_PER_CREDIT_CENTS,
      billingStatus: 'none',
      subscriptionStatus: 'none',
      updatedAt: now,
    });
  });

  await getUserUsageSummary(params.userId);

  const updatedSnapshot = await userRef.get();
  return parseUserProfile(params.userId, updatedSnapshot.data() ?? {});
}
