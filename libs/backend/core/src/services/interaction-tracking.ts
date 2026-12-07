import { FieldPath, FieldValue } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions/v2';
import { FirestorePaths } from '../lib/firestore-paths';
import { ArtifactType } from '@shared-types';

/**
 * Collect ancestor directory IDs by walking up parentId chain.
 * Returns [directoryId, parentId, grandparentId, ...] — leaf first.
 */
export async function getAncestorDirectoryIds(
  userId: string,
  directoryId: string,
): Promise<string[]> {
  const ancestors: string[] = [directoryId];
  let currentId: string | null = directoryId;

  // Walk up the tree (max 10 levels to match directory depth limit)
  for (let depth = 0; depth < 10 && currentId; depth++) {
    const dirDoc = await FirestorePaths.directory(userId, currentId).get();
    if (!dirDoc.exists) break;

    const parentId = dirDoc.data()?.parentId as string | null;
    if (!parentId) break;

    ancestors.push(parentId);
    currentId = parentId;
  }

  return ancestors;
}

/**
 * Recalculate interaction stats ancestry after a directory move.
 *
 * When a directory moves from oldParentId → newParentId, the old ancestor chain
 * had the moved subtree's totalSeconds rolled up into it; the new ancestor chain
 * does not yet. This function adjusts the affected ancestor stat documents in
 * batch so totals stay consistent.
 *
 * - ownSeconds on ancestors is never touched (it only reflects their own artifacts).
 * - The moved directory's own stat documents are correct and unchanged.
 */
export async function recalculateStatsForDirectoryMove(
  userId: string,
  movedDirectoryId: string,
  oldParentId: string | null,
  newParentId: string | null,
  receipts?: FirebaseFirestore.CollectionReference,
): Promise<void> {
  // Build old ancestor chain (excluding the moved directory itself)
  const oldAncestors = oldParentId
    ? await getAncestorDirectoryIds(userId, oldParentId)
    : [];

  // Build new ancestor chain (excluding the moved directory itself)
  const newAncestors = newParentId
    ? await getAncestorDirectoryIds(userId, newParentId)
    : [];

  const oldSet = new Set(oldAncestors);
  const newSet = new Set(newAncestors);

  // Ancestors that are in old chain only → need decrement
  const removedAncestors = oldAncestors.filter((id) => !newSet.has(id));
  // Ancestors that are in new chain only → need increment
  const addedAncestors = newAncestors.filter((id) => !oldSet.has(id));

  if (removedAncestors.length === 0 && addedAncestors.length === 0) {
    logger.info(
      'No ancestor changes after directory move, skipping stat recalculation',
      {
        userId,
        movedDirectoryId,
      },
    );
    return;
  }

  logger.info('Recalculating interaction stats after directory move', {
    userId,
    movedDirectoryId,
    removedAncestors,
    addedAncestors,
  });

  // Query all historical stat docs for the moved directory — each represents one
  // date and carries the full subtree's rolled-up contribution for that day.
  const statSnapshot = await FirestorePaths.interactionStats(userId)
    .where('directoryId', '==', movedDirectoryId)
    .get();

  if (statSnapshot.empty) {
    logger.info(
      'No interaction stats found for moved directory, nothing to recalculate',
      {
        userId,
        movedDirectoryId,
      },
    );
    return;
  }

  const db = FirestorePaths.interactionStats(userId).firestore;
  const BATCH_LIMIT = 500;
  let currentBatch = db.batch();
  let writesInBatch = 0;
  const batches = [currentBatch];

  const addWrite = () => {
    writesInBatch++;
    if (writesInBatch >= BATCH_LIMIT - (receipts ? 1 : 0)) {
      currentBatch = db.batch();
      batches.push(currentBatch);
      writesInBatch = 0;
    }
  };

  for (const statDoc of statSnapshot.docs) {
    const stat = statDoc.data();
    const date = stat.date as string;
    const totalSeconds = (stat.totalSeconds as number) || 0;
    const sessionCount = (stat.sessionCount as number) || 0;
    const byArtifactType =
      (stat.byArtifactType as Record<ArtifactType, number>) || {};

    // Decrement old-only ancestors
    for (const ancestorId of removedAncestors) {
      const statId = `${ancestorId}_${date}`;
      const statRef = FirestorePaths.interactionStat(userId, statId);

      currentBatch.set(
        statRef,
        {
          totalSeconds: FieldValue.increment(-totalSeconds),
          sessionCount: FieldValue.increment(-sessionCount),
          byArtifactType: Object.fromEntries(
            Object.entries(byArtifactType).map(([type, secs]) => [
              type,
              FieldValue.increment(-(secs as number)),
            ]),
          ),
        },
        {
          mergeFields: [
            'totalSeconds',
            'sessionCount',
            ...Object.keys(byArtifactType).map(
              (type) => new FieldPath('byArtifactType', type),
            ),
          ],
        },
      );
      addWrite();
    }

    // Increment new-only ancestors
    for (const ancestorId of addedAncestors) {
      const statId = `${ancestorId}_${date}`;
      const statRef = FirestorePaths.interactionStat(userId, statId);

      currentBatch.set(
        statRef,
        {
          userId,
          directoryId: ancestorId,
          date,
          totalSeconds: FieldValue.increment(totalSeconds),
          sessionCount: FieldValue.increment(sessionCount),
          byArtifactType: Object.fromEntries(
            Object.entries(byArtifactType).map(([type, secs]) => [
              type,
              FieldValue.increment(secs as number),
            ]),
          ),
        },
        {
          mergeFields: [
            'userId',
            'directoryId',
            'date',
            'totalSeconds',
            'sessionCount',
            ...Object.keys(byArtifactType).map(
              (type) => new FieldPath('byArtifactType', type),
            ),
          ],
        },
      );
      addWrite();
    }
  }

  // Commit all batches sequentially
  for (const [index, batch] of batches.entries()) {
    if (!receipts) {
      await batch.commit();
      continue;
    }
    // Commit the receipt alongside the increments so a worker retry cannot
    // apply the same batch twice.
    const receipt = receipts.doc(String(index));
    batch.create(receipt, { applied: true });
    try {
      await batch.commit();
    } catch (error) {
      if (!(await receipt.get()).exists) throw error;
    }
  }

  logger.info('Interaction stats recalculated after directory move', {
    userId,
    movedDirectoryId,
    statDocsProcessed: statSnapshot.size,
    removedAncestors: removedAncestors.length,
    addedAncestors: addedAncestors.length,
  });
}
