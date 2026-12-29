import type { UserOnboarding } from '@shared-types/onboarding';
import { parseUserOnboarding } from '@shared-types/onboarding';
import { getFirestore } from 'firebase-admin/firestore';
import { FirestorePaths } from '../lib/firestore-paths';
import {
  applyStarterRetry,
  decideStarterDocumentClaim,
  decideStarterFailure,
  serializeUserOnboarding,
  type StarterDocumentClaimDecision,
} from './user-onboarding-logic';

/** The account's onboarding state, or undefined for existing accounts. */
export async function getUserOnboarding(
  userId: string,
): Promise<UserOnboarding | undefined> {
  const snapshot = await FirestorePaths.user(userId).get();
  return parseUserOnboarding(snapshot.data()?.onboarding);
}

/**
 * Reads, changes and writes users/{uid}.onboarding in one transaction.
 * `change` returns the new state, or null to leave it unchanged.
 */
export async function updateUserOnboarding<T>(
  userId: string,
  change: (onboarding: UserOnboarding | undefined) => {
    next: UserOnboarding | null;
    result: T;
  },
): Promise<T> {
  const userRef = FirestorePaths.user(userId);
  return getFirestore().runTransaction(async (transaction) => {
    const snapshot = await transaction.get(userRef);
    const { next, result } = change(
      parseUserOnboarding(snapshot.data()?.onboarding),
    );
    if (next) {
      // update() replaces the whole onboarding map, so fields cleared in
      // `next` (such as starter.failedAt) are removed, not merged back.
      transaction.update(userRef, {
        onboarding: serializeUserOnboarding(next),
        updatedAt: new Date().toISOString(),
      });
    }
    return result;
  });
}

/** "Skip for now" on the welcome screen. Later states are left as they are. */
export async function skipOnboarding(
  userId: string,
): Promise<UserOnboarding | undefined> {
  return updateUserOnboarding(userId, (onboarding) => {
    if (!onboarding || onboarding.status !== 'pending') {
      return { next: null, result: onboarding };
    }
    const next: UserOnboarding = {
      ...onboarding,
      status: 'skipped',
      skippedAt: new Date().toISOString(),
    };
    return { next, result: next };
  });
}

/** Claims the one-time sample folder; false when it was already claimed. */
export async function claimSampleLibrary(userId: string): Promise<boolean> {
  return updateUserOnboarding(userId, (onboarding) => {
    if (!onboarding || onboarding.sampleClaimedAt || onboarding.sampleDirectoryId) {
      return { next: null, result: false };
    }
    return {
      next: { ...onboarding, sampleClaimedAt: new Date().toISOString() },
      result: true,
    };
  });
}

export async function recordSampleLibrary(
  userId: string,
  directoryId: string,
): Promise<void> {
  await updateUserOnboarding(userId, (onboarding) => ({
    next: onboarding ? { ...onboarding, sampleDirectoryId: directoryId } : null,
    result: undefined,
  }));
}

/** Takes one free starter document slot for this thread, if any is left. */
export async function claimStarterCourseDocument(
  userId: string,
  threadId: string,
): Promise<StarterDocumentClaimDecision> {
  return updateUserOnboarding(userId, (onboarding) => {
    const decision = decideStarterDocumentClaim({ onboarding, threadId });
    if (!decision.allowed || !onboarding) {
      return { next: null, result: decision };
    }
    // Starting a document ends a pending retry offer.
    return {
      next: {
        ...onboarding,
        starter: {
          ...onboarding.starter,
          documentsUsed: onboarding.starter.documentsUsed + 1,
          failedAt: undefined,
        },
      },
      result: decision,
    };
  });
}

/** Gives a slot back when the document could not be queued. */
export async function releaseStarterCourseDocument(
  userId: string,
  threadId: string,
): Promise<void> {
  await updateUserOnboarding(userId, (onboarding) => {
    if (!onboarding || onboarding.starter.threadId !== threadId) {
      return { next: null, result: undefined };
    }
    return {
      next: {
        ...onboarding,
        starter: {
          ...onboarding.starter,
          documentsUsed: Math.max(0, onboarding.starter.documentsUsed - 1),
        },
      },
      result: undefined,
    };
  });
}

export async function recordStarterCourseDocument(
  userId: string,
  documentId: string,
): Promise<void> {
  await updateUserOnboarding(userId, (onboarding) => {
    if (!onboarding || onboarding.starter.documentIds.includes(documentId)) {
      return { next: null, result: undefined };
    }
    return {
      next: {
        ...onboarding,
        starter: {
          ...onboarding.starter,
          documentIds: [...onboarding.starter.documentIds, documentId],
        },
      },
      result: undefined,
    };
  });
}

/** Records the course folder once; returns true when this call recorded it. */
export async function recordStarterCourseDirectory(
  userId: string,
  threadId: string,
  directoryId: string,
): Promise<boolean> {
  return updateUserOnboarding(userId, (onboarding) => {
    if (
      !onboarding ||
      onboarding.starter.threadId !== threadId ||
      onboarding.starter.directoryId
    ) {
      return { next: null, result: false };
    }
    return {
      next: {
        ...onboarding,
        starter: { ...onboarding.starter, directoryId },
      },
      result: true,
    };
  });
}

/** Claims the one starter quiz; false when it was already claimed. */
export async function claimStarterCourseQuiz(userId: string): Promise<boolean> {
  return updateUserOnboarding(userId, (onboarding) => {
    if (
      !onboarding ||
      onboarding.status !== 'started' ||
      onboarding.starter.quizClaimedAt
    ) {
      return { next: null, result: false };
    }
    return {
      next: {
        ...onboarding,
        starter: {
          ...onboarding.starter,
          quizClaimedAt: new Date().toISOString(),
        },
      },
      result: true,
    };
  });
}

/** Marks the starter course finished once its quiz is queued. */
export async function completeStarterCourse(
  userId: string,
  quizId: string | undefined,
): Promise<void> {
  const nowIso = new Date().toISOString();
  await updateUserOnboarding(userId, (onboarding) => {
    if (!onboarding || onboarding.status !== 'started') {
      return { next: null, result: undefined };
    }
    return {
      next: {
        ...onboarding,
        status: 'completed',
        completedAt: nowIso,
        starter: {
          ...onboarding.starter,
          ...(quizId ? { quizId } : {}),
        },
      },
      result: undefined,
    };
  });
}

/**
 * Every starter document failed. Grants the one free retry (slots back, a
 * retry offer on the welcome screen), or closes the course when the retry was
 * already used. Returns what happened.
 */
export async function handleStarterCourseFailure(
  userId: string,
): Promise<'retry' | 'close' | 'none'> {
  const nowIso = new Date().toISOString();
  return updateUserOnboarding(userId, (onboarding) => {
    if (!onboarding || onboarding.status !== 'started') {
      return { next: null, result: 'none' as const };
    }
    if (decideStarterFailure(onboarding) === 'retry') {
      return { next: applyStarterRetry(onboarding, nowIso), result: 'retry' as const };
    }
    return {
      next: { ...onboarding, status: 'completed', completedAt: nowIso },
      result: 'close' as const,
    };
  });
}
