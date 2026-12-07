import { documentId, getDocs, query, where } from 'firebase/firestore';
import { studyDayCollection } from './firestorePaths';
import type { IStudyDay } from './studyTimeMutations';

function finiteNonNegative(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : 0;
}

/** A stored study day as the app uses it; fields that are missing count as zero. */
export function toStudyDay(
  date: string,
  data: Record<string, unknown>,
): IStudyDay {
  return {
    date,
    totalSeconds: finiteNonNegative(data.totalSeconds),
    sessionCount: Math.floor(finiteNonNegative(data.sessionCount)),
  };
}

/** Study days from `startDate` to `endDate` (local `YYYY-MM-DD`, both included). */
export async function getStudyDaysFromFirestore(
  userId: string,
  range: { startDate: string; endDate: string },
): Promise<IStudyDay[]> {
  const snapshot = await getDocs(
    query(
      studyDayCollection(userId),
      where(documentId(), '>=', range.startDate),
      where(documentId(), '<=', range.endDate),
    ),
  );
  return snapshot.docs.map((day) => toStudyDay(day.id, day.data()));
}
