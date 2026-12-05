import { createHash } from 'node:crypto';
import { deleteSlideDeckImagesForUser } from '@study-forge/backend-artifacts/artifact-delete';
import {
  FieldValue,
  Timestamp,
  type DocumentReference,
  type DocumentSnapshot,
  type Transaction,
} from 'firebase-admin/firestore';
import { logger } from 'firebase-functions/v2';
import { HttpsError } from 'firebase-functions/v2/https';
import { z } from 'zod';
import {
  agentLibraryProposalSchema,
  agentProposedDeleteSchema,
  type PrepareAgentDeleteRequest,
  type PrepareAgentDeleteResponse,
  buildDirectoryItemId,
  type AgentReferencedItemType,
  type ApproveAgentLibraryChangesRequest,
} from '@shared-types';
import { FirestorePaths } from '@study-forge/backend-core/lib/firestore-paths';
import { computeExpiresAt } from '@study-forge/backend-core/lib/firestore-ttl';
import { recalculateStatsForDirectoryMove } from '@study-forge/backend-core/services/interaction-tracking';
import {
  artifactToDirectoryItem,
  documentToDirectoryItem,
  subdirectoryToDirectoryItem,
} from '@study-forge/backend-directories/directory-item-index';
import { DocumentService } from '@study-forge/backend-documents/document-storage';
import {
  libraryArtifactTypes,
  libraryCollections,
  libraryProposalRef,
  listReviewedDescendants,
  readLibraryForChanges,
  toReviewedLibraryItem,
} from './library-change-firestore';
import {
  buildLibraryChangePlan,
  isSameReviewedItem,
  matchesReviewedSteps,
  libraryPlanSchema,
  type LibraryChangeRequest,
  type LibraryChangeStep,
  type LibraryPlan,
} from './library-change-plan';

const countFields = {
  directory: 'childCount',
  document: 'documentCount',
  quiz: 'quizCount',
  flashcard: 'flashcardSetCount',
  slideDeck: 'slideDeckCount',
  diagramQuiz: 'diagramQuizCount',
  sequenceQuiz: 'sequenceQuizCount',
  matchQuiz: 'matchQuizCount',
} satisfies Record<AgentReferencedItemType, string>;

const MAX_APPLY_FAILURES = 5;

const cleanupSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('document'), id: z.string() }),
  z.object({ kind: z.literal('slides'), paths: z.array(z.string()) }),
  z.object({
    kind: z.literal('folderStats'),
    id: z.string(),
    from: z.string().nullable(),
    to: z.string().nullable(),
  }),
]);

type Cleanup = z.infer<typeof cleanupSchema>;

const storedProposalSchema = agentLibraryProposalSchema.extend({
  plan: libraryPlanSchema,
  checked: z.boolean(),
  failedAttempts: z.number().int().nonnegative().default(0),
  cleanup: cleanupSchema.optional(),
});

type StoredProposal = z.infer<typeof storedProposalSchema>;

class LibraryChangedError extends Error {
  constructor() {
    super(
      'The library changed after this preview. Ask the agent for a fresh plan.',
    );
  }
}

function folderIdFor(
  threadId: string,
  proposalId: string,
  key: string,
): string {
  return createHash('sha256')
    .update(`${threadId}:${proposalId}:${key}`)
    .digest('hex')
    .slice(0, 32);
}

export async function prepareLibraryProposal(
  userId: string,
  threadId: string,
  proposalId: string,
  request: LibraryChangeRequest,
): Promise<LibraryPlan> {
  return buildLibraryChangePlan(
    request,
    await readLibraryForChanges(userId),
    (key) => folderIdFor(threadId, proposalId, key),
  );
}

export function writeLibraryProposal(
  transaction: Transaction,
  userId: string,
  threadId: string,
  proposalId: string,
  plan: LibraryPlan,
  now: Date,
): void {
  transaction.create(libraryProposalRef(userId, threadId, proposalId), {
    plan,
    entries: plan.steps.map(({ entry }) => entry),
    status: 'pending',
    completedCount: 0,
    checked: false,
    expiresAt: computeExpiresAt(now, 'agentTurn').toDate().toISOString(),
  });
}

export async function approveAgentLibraryChanges(
  userId: string,
  input: ApproveAgentLibraryChangesRequest,
): Promise<{ success: true }> {
  const proposal = libraryProposalRef(userId, input.threadId, input.proposalId);
  const thread = proposal.parent.parent;
  if (!thread) throw new HttpsError('not-found', 'Chat not found.');

  await proposal.firestore.runTransaction(async (transaction) => {
    const [snapshot, threadSnapshot] = await transaction.getAll(
      proposal,
      thread,
    );
    const parsed = storedProposalSchema.safeParse(snapshot.data());
    if (!parsed.success || !threadSnapshot.exists) {
      throw new HttpsError('not-found', 'Library change proposal not found.');
    }
    if (
      input.retry &&
      parsed.data.status === 'failed' &&
      parsed.data.canRetry &&
      parsed.data.cleanup
    ) {
      transaction.update(proposal, {
        status: 'applying',
        failedAttempts: 0,
        error: FieldValue.delete(),
      });
      transaction.create(proposal.collection('retries').doc(), {
        approvedAt: FieldValue.serverTimestamp(),
      });
      return;
    }
    if (parsed.data.status !== 'pending') return;
    if (Date.parse(parsed.data.expiresAt) <= Date.now()) {
      throw new HttpsError(
        'failed-precondition',
        'This preview expired. Ask the agent for a fresh plan.',
      );
    }
    transaction.update(proposal, { status: 'applying' });
    transaction.create(proposal.collection('jobs').doc('apply'), {
      approvedAt: FieldValue.serverTimestamp(),
    });
  });
  return { success: true };
}

async function validateProposal(
  transaction: Transaction,
  userId: string,
  threadId: string,
  proposalId: string,
  plan: LibraryPlan,
): Promise<void> {
  const library = await readLibraryForChanges(userId, transaction);
  let rebuilt: LibraryPlan;
  try {
    const missingDeletes = new Set(
      plan.steps
        .filter(
          (step) =>
            step.entry.operation === 'delete' &&
            !library.some(
              (item) =>
                item.itemType === step.entry.itemType &&
                item.id === step.entry.id,
            ),
        )
        .map((step) => `${step.entry.itemType}:${step.entry.id}`),
    );
    // Restore reviewed missing targets only for comparison. New dependents still invalidate the preview.
    const reviewedMissing = plan.steps.flatMap((step) =>
      missingDeletes.has(`${step.entry.itemType}:${step.entry.id}`) && step.item
        ? [step.item]
        : [],
    );
    rebuilt = buildLibraryChangePlan(
      plan.request,
      [...library, ...reviewedMissing],
      (key) => folderIdFor(threadId, proposalId, key),
    );
  } catch {
    throw new LibraryChangedError();
  }
  if (!matchesReviewedSteps(plan.steps, rebuilt.steps))
    throw new LibraryChangedError();
}

function changeCount(
  transaction: Transaction,
  snapshot: DocumentSnapshot | undefined,
  itemType: AgentReferencedItemType,
  delta: number,
): void {
  if (!snapshot?.exists) return;
  transaction.update(snapshot.ref, {
    [countFields[itemType]]: FieldValue.increment(delta),
    updatedAt: FieldValue.serverTimestamp(),
  });
}

function countsItem(snapshot: DocumentSnapshot): boolean {
  const status = snapshot.get('generationStatus');
  return !status || status === 'completed';
}

function removeIndex(
  transaction: Transaction,
  userId: string,
  parentId: string | null,
  itemType: AgentReferencedItemType,
  id: string,
): void {
  if (!parentId) return;
  const key = buildDirectoryItemId(
    itemType === 'directory' ? 'subdirectory' : itemType,
    id,
  );
  transaction.delete(FirestorePaths.directoryItem(userId, parentId, key));
}

async function getDestination(
  transaction: Transaction,
  userId: string,
  step: LibraryChangeStep,
): Promise<DocumentSnapshot | undefined> {
  if (!step.destinationId) return undefined;
  const snapshot = await transaction.get(
    FirestorePaths.directory(userId, step.destinationId),
  );
  if (!snapshot.exists || snapshot.get('path') !== step.destinationPath)
    throw new LibraryChangedError();
  return snapshot;
}

async function assertFolderNameAvailable(
  transaction: Transaction,
  userId: string,
  step: LibraryChangeStep,
): Promise<void> {
  const siblings = await transaction.get(
    FirestorePaths.directories(userId)
      .where('parentId', '==', step.destinationId)
      .select('name'),
  );
  const name = step.entry.title.toLowerCase();
  if (
    siblings.docs.some(
      (doc) =>
        doc.id !== step.entry.id &&
        String(doc.get('name')).toLowerCase() === name,
    )
  ) {
    throw new LibraryChangedError();
  }
}

function createFolder(
  transaction: Transaction,
  userId: string,
  ref: DocumentReference,
  step: LibraryChangeStep,
  destination: DocumentSnapshot | undefined,
): void {
  const path = folderPath(step);
  const now = Timestamp.now();
  const data = {
    userId,
    name: step.entry.title,
    parentId: step.destinationId,
    path,
    level: path.split('/').length - 2,
    ...Object.fromEntries(
      Object.values(countFields).map((field) => [field, 0]),
    ),
    ruleIds: [],
    createdAt: now,
    updatedAt: now,
  };
  transaction.create(ref, data);
  if (step.destinationId) {
    const index = subdirectoryToDirectoryItem(ref.id, step.destinationId, data);
    transaction.set(
      FirestorePaths.directoryItem(userId, step.destinationId, index.id),
      index,
    );
  }
  changeCount(transaction, destination, 'directory', 1);
}

function folderPath(step: LibraryChangeStep): string {
  return `${step.destinationPath === '/' ? '' : step.destinationPath}/${step.entry.title}`;
}

async function moveFolder(
  transaction: Transaction,
  userId: string,
  step: LibraryChangeStep,
  snapshot: DocumentSnapshot,
): Promise<void> {
  const oldPath = step.item?.path;
  if (!oldPath) throw new LibraryChangedError();
  const descendants = await listReviewedDescendants(
    userId,
    oldPath,
    transaction,
  );
  const expected = new Map(step.descendants?.map((item) => [item.id, item]));
  if (
    descendants.length !== expected.size ||
    descendants.some((item) => {
      const previous = expected.get(item.id);
      return !previous || !isSameReviewedItem(previous, item);
    })
  )
    throw new LibraryChangedError();

  const path = folderPath(step);
  const now = Timestamp.now();
  const { id } = snapshot;
  const { destinationId } = step;
  const current = { ...snapshot.data() };
  delete current.sortOrder;
  const change = {
    parentId: destinationId,
    path,
    level: path.split('/').length - 2,
    updatedAt: now,
  };
  transaction.update(snapshot.ref, {
    ...change,
    sortOrder: FieldValue.delete(),
  });
  if (destinationId) {
    const index = subdirectoryToDirectoryItem(id, destinationId, {
      ...current,
      ...change,
    });
    transaction.set(
      FirestorePaths.directoryItem(userId, destinationId, index.id),
      index,
    );
  }
  for (const descendant of descendants) {
    const descendantPath = path + (descendant.path ?? '').slice(oldPath.length);
    transaction.update(FirestorePaths.directory(userId, descendant.id), {
      path: descendantPath,
      level: descendantPath.split('/').length - 2,
      updatedAt: now,
    });
  }
}

async function moveContent(
  transaction: Transaction,
  userId: string,
  step: LibraryChangeStep,
  snapshot: DocumentSnapshot,
): Promise<void> {
  const { destinationId, entry } = step;
  if (!destinationId || entry.itemType === 'directory')
    throw new LibraryChangedError();
  const now = Timestamp.now();
  const data = {
    ...snapshot.data(),
    directoryId: destinationId,
    updatedAt: now,
  };
  const index =
    entry.itemType === 'document'
      ? documentToDirectoryItem(snapshot.id, data)
      : artifactToDirectoryItem(snapshot.id, entry.itemType, data);
  if (!index) throw new LibraryChangedError();
  if (entry.itemType === 'document') {
    const target = await transaction.get(
      FirestorePaths.directoryItems(userId, destinationId)
        .where('itemType', '==', 'document')
        .select('sortOrder'),
    );
    const orders = target.docs
      .map((doc) => doc.get('sortOrder'))
      .filter((value): value is number => typeof value === 'number');
    if (orders.length) index.sortOrder = Math.min(...orders) - 1;
  }
  transaction.update(snapshot.ref, {
    directoryId: destinationId,
    updatedAt: now,
  });
  transaction.set(
    FirestorePaths.directoryItem(userId, destinationId, index.id),
    index,
  );
}

async function assertDeleteStillSafe(
  transaction: Transaction,
  userId: string,
  step: LibraryChangeStep,
): Promise<void> {
  const { id, itemType } = step.entry;
  if (itemType === 'document') {
    const dependents = await Promise.all(
      libraryArtifactTypes.map((type) =>
        transaction.get(
          libraryCollections[type](userId)
            .where('documentId', '==', id)
            .limit(1),
        ),
      ),
    );
    if (dependents.some((snapshot) => !snapshot.empty))
      throw new LibraryChangedError();
  } else if (itemType === 'directory') {
    const contents = await Promise.all(
      Object.entries(libraryCollections).map(([type, collection]) =>
        transaction.get(
          collection(userId)
            .where(type === 'directory' ? 'parentId' : 'directoryId', '==', id)
            .limit(1),
        ),
      ),
    );
    if (contents.some((snapshot) => !snapshot.empty))
      throw new LibraryChangedError();
  }
}

function cleanupForDelete(
  entry: LibraryChangeStep['entry'],
  snapshot: DocumentSnapshot,
): Cleanup | undefined {
  if (entry.itemType === 'document') return { kind: 'document', id: entry.id };
  if (entry.itemType !== 'slideDeck') return;
  const slides = z
    .array(z.object({ imageStoragePath: z.string().optional() }))
    .safeParse(snapshot.get('slides'));
  const paths = slides.success
    ? slides.data.flatMap((slide) =>
        slide.imageStoragePath ? [slide.imageStoragePath] : [],
      )
    : [];
  if (paths.length) return { kind: 'slides', paths: [...new Set(paths)] };
}

async function applyStep(
  transaction: Transaction,
  userId: string,
  step: LibraryChangeStep,
): Promise<Cleanup | undefined> {
  const { itemType, operation, id } = step.entry;
  const ref = libraryCollections[itemType](userId).doc(id);
  const destination = await getDestination(transaction, userId, step);
  if (itemType === 'directory' && operation !== 'delete') {
    await assertFolderNameAvailable(transaction, userId, step);
  }
  if (operation === 'create') {
    if ((await transaction.get(ref)).exists) throw new LibraryChangedError();
    createFolder(transaction, userId, ref, step, destination);
    return;
  }

  const snapshot = await transaction.get(ref);
  if (!snapshot.exists && operation === 'delete')
    return cleanupForDelete(step.entry, snapshot);
  const actual = toReviewedLibraryItem(itemType, snapshot);
  if (!step.item || !actual || !isSameReviewedItem(step.item, actual))
    throw new LibraryChangedError();
  const source = actual.parentId
    ? await transaction.get(FirestorePaths.directory(userId, actual.parentId))
    : undefined;
  if ((source?.get('path') ?? '/') !== step.sourcePath)
    throw new LibraryChangedError();
  if (operation === 'delete') {
    await assertDeleteStillSafe(transaction, userId, step);
    if (itemType === 'directory') {
      const index = await transaction.get(
        FirestorePaths.directoryItems(userId, id),
      );
      for (const row of index.docs) transaction.delete(row.ref);
    }
    transaction.delete(ref);
    removeIndex(transaction, userId, actual.parentId, itemType, id);
    if (countsItem(snapshot)) changeCount(transaction, source, itemType, -1);
    return cleanupForDelete(step.entry, snapshot);
  }

  if (itemType === 'directory')
    await moveFolder(transaction, userId, step, snapshot);
  else await moveContent(transaction, userId, step, snapshot);

  removeIndex(transaction, userId, actual.parentId, itemType, id);
  if (countsItem(snapshot)) {
    changeCount(transaction, source, itemType, -1);
    changeCount(transaction, destination, itemType, 1);
  }
  return itemType === 'directory'
    ? { kind: 'folderStats', id, from: actual.parentId, to: step.destinationId }
    : undefined;
}

async function cleanUp(
  userId: string,
  ref: DocumentReference,
  index: number,
  cleanup: Cleanup,
): Promise<void> {
  switch (cleanup.kind) {
    case 'document':
      await DocumentService.deleteDocument(userId, cleanup.id);
      return;
    case 'slides':
      await deleteSlideDeckImagesForUser(userId, cleanup.paths);
      return;
    case 'folderStats':
      await recalculateStatsForDirectoryMove(
        userId,
        cleanup.id,
        cleanup.from,
        cleanup.to,
        ref.collection(`stats-${index}`),
      );
  }
}

/** This worker is driven by the approval write. The journal and every library
 * record change commit together, so concurrent deliveries cannot repeat a step. */
export async function runAgentLibraryChanges(
  userId: string,
  threadId: string,
  proposalId: string,
): Promise<void> {
  const ref = libraryProposalRef(userId, threadId, proposalId);
  let progress: StoredProposal | undefined;
  try {
    for (;;) {
      const result = await ref.firestore.runTransaction(async (transaction) => {
        progress = undefined;
        const snapshot = await transaction.get(ref);
        if (snapshot.get('status') !== 'applying')
          return { kind: 'stop' } as const;
        const proposal = storedProposalSchema.parse(snapshot.data());
        progress = proposal;
        if (!proposal.checked) {
          await validateProposal(
            transaction,
            userId,
            threadId,
            proposalId,
            proposal.plan,
          );
          transaction.update(ref, { checked: true });
          return { kind: 'continue' } as const;
        }
        const index = proposal.completedCount;
        if (proposal.cleanup)
          return { kind: 'cleanup', index, cleanup: proposal.cleanup } as const;
        const step = proposal.plan.steps[index];
        if (!step) {
          transaction.update(ref, { status: 'completed' });
          return { kind: 'stop' } as const;
        }

        const cleanup = await applyStep(transaction, userId, step);
        transaction.update(ref, {
          completedCount: index + 1,
          ...(cleanup ? { cleanup } : {}),
        });
        return { kind: 'continue' } as const;
      });
      if (result.kind === 'stop') return;
      if (result.kind === 'cleanup') {
        await cleanUp(userId, ref, result.index, result.cleanup);
        await ref.firestore.runTransaction(async (transaction) => {
          const proposal = storedProposalSchema.parse(
            (await transaction.get(ref)).data(),
          );
          if (
            proposal.status === 'applying' &&
            proposal.completedCount === result.index &&
            proposal.cleanup
          ) {
            transaction.update(ref, { cleanup: FieldValue.delete() });
          }
        });
      }
    }
  } catch (error) {
    const outcome = await ref.firestore.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (snapshot.get('status') !== 'applying') return 'stop';
      const parsed = storedProposalSchema.safeParse(snapshot.data());
      const proposal = parsed.success ? parsed.data : undefined;
      const stale = error instanceof LibraryChangedError;
      if (
        proposal &&
        progress &&
        (proposal.checked !== progress.checked ||
          proposal.completedCount !== progress.completedCount ||
          Boolean(proposal.cleanup) !== Boolean(progress.cleanup))
      ) {
        // Another delivery advanced the journal. A failure in the previous
        // phase must not stop the current work or consume its retry budget.
        return 'retry';
      }

      const failedAttempts =
        proposal && !stale ? proposal.failedAttempts + 1 : undefined;
      if (failedAttempts !== undefined && failedAttempts < MAX_APPLY_FAILURES) {
        transaction.update(ref, { failedAttempts });
        return 'retry';
      }

      transaction.update(ref, {
        ...(failedAttempts !== undefined ? { failedAttempts } : {}),
        canRetry: !stale && Boolean(proposal?.cleanup),
        status: stale && proposal?.completedCount === 0 ? 'stale' : 'failed',
        error: stale
          ? error.message
          : proposal?.cleanup
            ? 'A library item changed, but its cleanup did not finish. The remaining changes were not applied.'
            : 'A change failed. Ask the agent to review the remaining items.',
      });
      return 'failed';
    });
    if (outcome === 'retry') throw error;
    if (outcome === 'stop') return;
    logger.error('Workspace agent library change stopped', {
      userId,
      threadId,
      proposalId,
      error,
    });
  }
}

/** Historical cards are reviewed against the current library before approval. */
export async function prepareAgentDelete(
  userId: string,
  input: PrepareAgentDeleteRequest,
): Promise<PrepareAgentDeleteResponse> {
  if (input.targetType === 'rule')
    throw new HttpsError(
      'invalid-argument',
      'Use prompt deletion for prompts.',
    );
  const itemType = input.targetType;
  const proposalId = createHash('sha256')
    .update(`${input.messageId}:legacy-library-deletes`)
    .digest('hex');
  const ref = libraryProposalRef(userId, input.threadId, proposalId);
  return ref.firestore.runTransaction(async (transaction) => {
    const message = await transaction.get(
      FirestorePaths.agentThreadMessages(userId, input.threadId).doc(
        input.messageId,
      ),
    );
    const proposals = z
      .array(agentProposedDeleteSchema)
      .safeParse(message.get('proposedDeletes'));
    if (
      !proposals.success ||
      !proposals.data.some(
        (proposal) =>
          proposal.targetType === itemType &&
          proposal.targetId === input.targetId,
      )
    )
      throw new HttpsError('not-found', 'Delete proposal not found.');
    const existing = await transaction.get(ref);
    if (existing.exists)
      return { success: true, proposalId, alreadyDeleted: false };
    const library = await readLibraryForChanges(userId, transaction);
    const deletes = proposals.data.flatMap((proposal) => {
      if (proposal.targetType === 'rule') return [];
      const targetType = proposal.targetType;
      return library.some(
        (item) => item.itemType === targetType && item.id === proposal.targetId,
      )
        ? [{ itemType: targetType, id: proposal.targetId }]
        : [];
    });
    if (deletes.length) {
      const plan = buildLibraryChangePlan(
        { folders: [], moves: [], deletes, includeLinkedArtifacts: false },
        library,
        () => '',
      );
      writeLibraryProposal(
        transaction,
        userId,
        input.threadId,
        proposalId,
        plan,
        new Date(),
      );
    } else {
      transaction.create(ref, {
        entries: [],
        status: 'completed',
        completedCount: 0,
        expiresAt: new Date().toISOString(),
      });
    }
    transaction.update(message.ref, { libraryProposalId: proposalId });
    transaction.update(FirestorePaths.agentThread(userId, input.threadId), {
      lastMessageAt: FieldValue.serverTimestamp(),
    });
    return { success: true, proposalId, alreadyDeleted: false };
  });
}
