import {
  getDoc,
  increment,
  runTransaction,
  serverTimestamp,
  type DocumentData,
} from 'firebase/firestore';
import type { ArtifactType } from '@shared-types';
import { getClientDb } from './clientDb';
import {
  directoryRef,
  interactionStatRef,
  studyDayRef,
} from './firestorePaths';
import type { IStudyPiece } from './studyClock';
import {
  compactIntervals,
  countSessions,
  flatToIntervals,
  intervalsToFlat,
  unionIntervals,
  unionSeconds,
  type StudyInterval,
} from './studyIntervals';

/** Ids of pieces already counted in a day; older ones are dropped beyond this. */
const MAX_REMEMBERED_PIECE_IDS = 1500;

/** A study day as stored in `users/{uid}/studyDays/{localDate}`. */
export interface IStudyDay {
  /** Local calendar day, `YYYY-MM-DD` (the document id). */
  date: string;
  /** Time on that day, with overlapping devices counted once. */
  totalSeconds: number;
  /** Stretches separated by a pause of more than ten minutes. */
  sessionCount: number;
}

export interface IStudyDayPlan {
  intervals: number[];
  pieceIds: Record<string, true>;
  totalSeconds: number;
  sessionCount: number;
  /** Pieces not counted before. Only these may change folder totals. */
  added: IStudyPiece[];
}

export interface IFolderStatIncrement {
  totalSeconds: number;
  ownSeconds: number;
  byArtifactType: Partial<Record<ArtifactType, number>>;
}

export function pieceSeconds(piece: Pick<IStudyPiece, 'startMs' | 'endMs'>) {
  return Math.max(0, Math.round((piece.endMs - piece.startMs) / 1000));
}

function pieceOrder(id: string): number {
  const start = Number(id.slice(id.lastIndexOf(':') + 1));
  return Number.isFinite(start) ? start : 0;
}

function readPieceIds(value: unknown): string[] {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? Object.keys(value)
    : [];
}

/**
 * What a day's document should hold after these pieces. Pieces seen before are
 * skipped, so a retry after a write that did go through changes nothing.
 */
export function planStudyDayUpdate(
  existing: DocumentData | undefined,
  pieces: IStudyPiece[],
): IStudyDayPlan {
  const seen = new Set(readPieceIds(existing?.pieceIds));
  const added: IStudyPiece[] = [];
  for (const piece of pieces) {
    if (seen.has(piece.id)) continue;
    seen.add(piece.id);
    added.push(piece);
  }

  const intervals: StudyInterval[] = compactIntervals(
    unionIntervals([
      ...flatToIntervals(existing?.intervals),
      ...added.map((piece): StudyInterval => [piece.startMs, piece.endMs]),
    ]),
  );

  const remembered = [...seen]
    .sort((a, b) => pieceOrder(a) - pieceOrder(b))
    .slice(-MAX_REMEMBERED_PIECE_IDS);

  return {
    intervals: intervalsToFlat(intervals),
    pieceIds: Object.fromEntries(remembered.map((id) => [id, true as const])),
    totalSeconds: unionSeconds(intervals),
    sessionCount: countSessions(intervals),
    added,
  };
}

/**
 * Seconds to add to each folder's stats. A piece counts for its own folder
 * (`ownSeconds`) and for every folder above it (`totalSeconds`), like before.
 * `chains` lists a folder and its parents, nearest first.
 */
export function planFolderStats(
  pieces: IStudyPiece[],
  chains: ReadonlyMap<string, string[]>,
): Map<string, IFolderStatIncrement> {
  const result = new Map<string, IFolderStatIncrement>();
  for (const piece of pieces) {
    const seconds = pieceSeconds(piece);
    if (!piece.directoryId || seconds <= 0) continue;
    const chain = chains.get(piece.directoryId) ?? [piece.directoryId];
    chain.forEach((folderId, index) => {
      const entry = result.get(folderId) ?? {
        totalSeconds: 0,
        ownSeconds: 0,
        byArtifactType: {},
      };
      entry.totalSeconds += seconds;
      if (index === 0) entry.ownSeconds += seconds;
      if (piece.artifactType)
        entry.byArtifactType[piece.artifactType] =
          (entry.byArtifactType[piece.artifactType] ?? 0) + seconds;
      result.set(folderId, entry);
    });
  }
  return result;
}

/** A folder and its parents, nearest first. A missing folder ends the walk. */
export async function getAncestorDirectoryIds(
  userId: string,
  directoryId: string,
): Promise<string[]> {
  const ancestors: string[] = [directoryId];
  let currentId: string | null = directoryId;

  for (let depth = 0; depth < 10 && currentId; depth += 1) {
    const dirDoc = await getDoc(directoryRef(userId, currentId));
    if (!dirDoc.exists()) break;
    const parentId = dirDoc.data().parentId as string | null | undefined;
    if (!parentId) break;
    ancestors.push(parentId);
    currentId = parentId;
  }

  return ancestors;
}

/**
 * Save study time (ADR 024). Safe to call again with the same pieces: a piece is
 * counted once, by its id. Pieces are saved a local day at a time.
 */
export async function recordStudyPiecesInFirestore(
  userId: string,
  pieces: IStudyPiece[],
): Promise<void> {
  if (pieces.length === 0) return;

  const byDate = new Map<string, IStudyPiece[]>();
  for (const piece of pieces) {
    const day = byDate.get(piece.localDate) ?? [];
    day.push(piece);
    byDate.set(piece.localDate, day);
  }

  const chains = new Map<string, string[]>();
  for (const piece of pieces) {
    if (piece.directoryId && !chains.has(piece.directoryId))
      chains.set(
        piece.directoryId,
        await getAncestorDirectoryIds(userId, piece.directoryId),
      );
  }

  const db = getClientDb();
  for (const [date, dayPieces] of byDate) {
    await runTransaction(db, async (transaction) => {
      const dayRef = studyDayRef(userId, date);
      const snapshot = await transaction.get(dayRef);
      const plan = planStudyDayUpdate(
        snapshot.exists() ? snapshot.data() : undefined,
        dayPieces,
      );
      if (plan.added.length === 0) return;

      transaction.set(dayRef, {
        intervals: plan.intervals,
        pieceIds: plan.pieceIds,
        totalSeconds: plan.totalSeconds,
        sessionCount: plan.sessionCount,
        updatedAt: serverTimestamp(),
      });

      for (const [folderId, add] of planFolderStats(plan.added, chains)) {
        const types = Object.keys(add.byArtifactType) as ArtifactType[];
        transaction.set(
          interactionStatRef(userId, `${folderId}_${date}`),
          {
            userId,
            directoryId: folderId,
            date,
            totalSeconds: increment(add.totalSeconds),
            ownSeconds: increment(add.ownSeconds),
            byArtifactType: Object.fromEntries(
              types.map((type) => [
                type,
                increment(add.byArtifactType[type] ?? 0),
              ]),
            ),
          },
          // `merge: true` adds the increments; `mergeFields` would overwrite the totals.
          { merge: true },
        );
      }
    });
  }
}
