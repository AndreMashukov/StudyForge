import {
  getDocs,
  increment,
  query,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { ArtifactType, InteractionStat } from '@shared-types';
import { getAncestorDirectoryIds } from '@studyforge/client-data/studyTimeMutations';
import { db } from '../config/firebase';
import {
  interactionStatCollection,
  interactionStatRef,
} from './firestorePaths';

const EMPTY_ARTIFACT_COUNTS: Record<ArtifactType, number> = {
  document: 0,
  quiz: 0,
  flashcardSet: 0,
  slideDeck: 0,
  diagramQuiz: 0,
  sequenceQuiz: 0,
  matchQuiz: 0,
};

export async function getInteractionStatsFromFirestore(
  userId: string,
  data: {
    directoryId?: string;
    startDate: string;
    endDate: string;
  },
): Promise<InteractionStat[]> {
  const constraints = [
    where('date', '>=', data.startDate),
    where('date', '<=', data.endDate),
    ...(data.directoryId ? [where('directoryId', '==', data.directoryId)] : []),
  ];

  const snapshot = await getDocs(
    query(interactionStatCollection(userId), ...constraints),
  );

  return snapshot.docs.map((statDoc) => {
    const d = statDoc.data();
    return {
      id: statDoc.id,
      userId: d.userId as string,
      directoryId: d.directoryId as string,
      date: d.date as string,
      totalSeconds: (d.totalSeconds as number) || 0,
      ownSeconds: (d.ownSeconds as number) || 0,
      byArtifactType: {
        ...EMPTY_ARTIFACT_COUNTS,
        ...(d.byArtifactType as
          | Partial<Record<ArtifactType, number>>
          | undefined),
      },
      sessionCount: (d.sessionCount as number) || 0,
    };
  });
}

export async function recalculateStatsForDirectoryMove(
  userId: string,
  movedDirectoryId: string,
  oldParentId: string | null,
  newParentId: string | null,
): Promise<void> {
  const oldAncestors = oldParentId
    ? await getAncestorDirectoryIds(userId, oldParentId)
    : [];
  const newAncestors = newParentId
    ? await getAncestorDirectoryIds(userId, newParentId)
    : [];

  const oldSet = new Set(oldAncestors);
  const newSet = new Set(newAncestors);
  const removedAncestors = oldAncestors.filter((id) => !newSet.has(id));
  const addedAncestors = newAncestors.filter((id) => !oldSet.has(id));

  if (removedAncestors.length === 0 && addedAncestors.length === 0) {
    return;
  }

  const movedStatsSnap = await getDocs(
    query(
      interactionStatCollection(userId),
      where('directoryId', '==', movedDirectoryId),
    ),
  );

  if (movedStatsSnap.empty) {
    return;
  }

  for (const movedStat of movedStatsSnap.docs) {
    const statData = movedStat.data();
    const date = statData.date as string;
    const totalSeconds = (statData.totalSeconds as number) || 0;
    const byArtifactType =
      (statData.byArtifactType as Record<string, number>) || {};

    const batch = writeBatch(db);

    for (const ancestorId of removedAncestors) {
      const statRef = interactionStatRef(userId, `${ancestorId}_${date}`);
      batch.set(
        statRef,
        {
          totalSeconds: increment(-totalSeconds),
          byArtifactType: Object.fromEntries(
            Object.entries(byArtifactType).map(([type, seconds]) => [
              type,
              increment(-seconds),
            ]),
          ),
        },
        { merge: true },
      );
    }

    for (const ancestorId of addedAncestors) {
      const statRef = interactionStatRef(userId, `${ancestorId}_${date}`);
      batch.set(
        statRef,
        {
          userId,
          directoryId: ancestorId,
          date,
          totalSeconds: increment(totalSeconds),
          ownSeconds: increment(0),
          byArtifactType: Object.fromEntries(
            Object.entries(byArtifactType).map(([type, seconds]) => [
              type,
              increment(seconds),
            ]),
          ),
          sessionCount: increment(0),
        },
        { merge: true },
      );
    }

    await batch.commit();
  }
}
