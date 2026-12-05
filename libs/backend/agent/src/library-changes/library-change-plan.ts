import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import {
  DIRECTORY_CONSTRAINTS,
  agentLibraryChangeEntrySchema,
  agentReferencedItemTypeSchema,
  type AgentReferencedItemType,
} from '@shared-types';

export const MAX_LIBRARY_CHANGES = 200;

const id = z
  .string()
  .trim()
  .min(1)
  .max(1500)
  .refine(
    (value) => !value.includes('/') && value !== '.' && value !== '..',
    'Expected a library item ID',
  );
const directoryId = id
  .nullable()
  .transform((value) => (value === 'root' ? null : value));
const itemRefSchema = z.object({ itemType: agentReferencedItemTypeSchema, id });
export const libraryChangeRequestSchema = z.object({
  folders: z
    .array(
      z.object({
        key: id,
        name: z.string().trim().min(1),
        parentId: directoryId,
      }),
    )
    .max(MAX_LIBRARY_CHANGES)
    .default([]),
  moves: z
    .array(
      itemRefSchema
        .extend({
          destinationId: directoryId.optional(),
          newFolderKey: id.optional(),
        })
        .refine(
          (entry) =>
            (entry.destinationId !== undefined) !==
            (entry.newFolderKey !== undefined),
          'Specify one destination',
        ),
    )
    .max(MAX_LIBRARY_CHANGES)
    .default([]),
  includeLinkedArtifacts: z.boolean().default(false),
  deletes: z.array(itemRefSchema).max(MAX_LIBRARY_CHANGES).default([]),
});

export const libraryItemSchema = itemRefSchema.extend({
  title: z.string(),
  parentId: z.string().nullable(),
  path: z.string().optional(),
  version: z.string(),
  primaryDocumentId: z.string().optional(),
  documentIds: z.array(z.string()).optional(),
  pending: z.boolean().optional(),
});

const stepSchema = z.object({
  entry: agentLibraryChangeEntrySchema,
  item: libraryItemSchema.optional(),
  destinationId: z.string().nullable(),
  destinationPath: z.string(),
  sourcePath: z.string().optional(),
  descendants: z.array(libraryItemSchema).optional(),
});

export type LibraryChangeRequest = z.infer<typeof libraryChangeRequestSchema>;
export type LibraryChangeStep = z.infer<typeof stepSchema>;
export type LibraryItem = z.infer<typeof libraryItemSchema>;

export const libraryPlanSchema = z.object({
  request: libraryChangeRequestSchema,
  steps: z.array(stepSchema),
});

export type LibraryPlan = z.infer<typeof libraryPlanSchema>;

export function libraryItemKey(
  itemType: AgentReferencedItemType,
  itemId: string,
): string {
  return `${itemType}:${itemId}`;
}

export function isSameReviewedItem(
  expected: LibraryItem,
  actual: LibraryItem,
): boolean {
  return (
    expected.id === actual.id &&
    expected.itemType === actual.itemType &&
    expected.title === actual.title &&
    expected.parentId === actual.parentId &&
    expected.path === actual.path &&
    expected.version === actual.version &&
    expected.primaryDocumentId === actual.primaryDocumentId &&
    // Older previews did not record documentIds; `version` still covers edits.
    (expected.documentIds === undefined ||
      JSON.stringify(expected.documentIds) ===
        JSON.stringify(actual.documentIds ?? [])) &&
    expected.pending === actual.pending
  );
}

/** Compares a stored preview with a rebuilt one, allowing for older item shapes. */
export function matchesReviewedSteps(
  reviewed: LibraryChangeStep[],
  rebuilt: LibraryChangeStep[],
): boolean {
  const comparable = rebuilt.map((step, index) => {
    const stored = reviewed[index]?.item;
    if (!step.item || !stored || stored.documentIds !== undefined) return step;
    const item = { ...step.item };
    delete item.documentIds;
    return { ...step, item };
  });
  return isDeepStrictEqual(comparable, reviewed);
}

function joinFolder(parentPath: string, name: string): string {
  return `${parentPath === '/' ? '' : parentPath}/${name}`;
}

function isFolderInside(folder: LibraryItem, parentPath: string): boolean {
  return folder.path?.startsWith(`${parentPath}/`) ?? false;
}

function assertFolderName(name: string): void {
  if (
    name.length > DIRECTORY_CONSTRAINTS.MAX_NAME_LENGTH ||
    DIRECTORY_CONSTRAINTS.RESERVED_NAMES.some(
      (reserved) => reserved.toLowerCase() === name.toLowerCase(),
    ) ||
    /[/\\:*?"<>|]/.test(name)
  ) {
    throw new Error(`Invalid folder name "${name}".`);
  }
}

export function buildLibraryChangePlan(
  request: LibraryChangeRequest,
  library: LibraryItem[],
  newFolderId: (key: string) => string,
): LibraryPlan {
  const items = new Map(
    library.map((item) => [libraryItemKey(item.itemType, item.id), item]),
  );
  const originalItems = new Map(items);
  const steps: LibraryChangeStep[] = [];
  const get = (
    itemType: AgentReferencedItemType,
    itemId: string,
  ): LibraryItem => {
    const item = items.get(libraryItemKey(itemType, itemId));
    if (!item)
      throw new Error(
        'An item or destination could not be found. Look it up again.',
      );
    return item;
  };
  const folders = () =>
    [...items.values()].filter((item) => item.itemType === 'directory');
  const parentPath = (parentId: string | null) =>
    parentId ? (get('directory', parentId).path ?? '/') : '/';
  const sourceFolderPath = (parentId: string | null) =>
    parentId
      ? (items.get(libraryItemKey('directory', parentId))?.path ?? '/')
      : '/';
  const assertFolderLocation = (
    name: string,
    parentId: string | null,
    path: string,
  ) => {
    if (
      folders().some(
        (folder) =>
          folder.parentId === parentId &&
          folder.title.toLowerCase() === name.toLowerCase(),
      )
    ) {
      throw new Error(`A folder already exists at ${path}.`);
    }
    if (path.split('/').length - 1 > DIRECTORY_CONSTRAINTS.MAX_DEPTH) {
      throw new Error(`The folder ${path} would be nested too deeply.`);
    }
  };
  const newIds = new Map<string, string>();

  for (const folder of request.folders) {
    assertFolderName(folder.name);
    if (newIds.has(folder.key))
      throw new Error('New folder keys must be unique.');
    const folderId = newFolderId(folder.key);
    if (items.has(libraryItemKey('directory', folderId)))
      throw new Error('New folder already exists.');
    const path = joinFolder(parentPath(folder.parentId), folder.name);
    assertFolderLocation(folder.name, folder.parentId, path);
    newIds.set(folder.key, folderId);
    const { parentId, name } = folder;
    items.set(libraryItemKey('directory', folderId), {
      id: folderId,
      itemType: 'directory',
      parentId,
      title: name,
      path,
      version: '',
    });
    steps.push({
      entry: {
        operation: 'create',
        itemType: 'directory',
        id: folderId,
        title: name,
        to: path,
      },
      destinationId: parentId,
      destinationPath: parentPath(parentId),
    });
  }

  const requestedMoves = new Map<
    string,
    { item: LibraryItem; destinationId: string | null }
  >();
  for (const move of request.moves) {
    const item = get(move.itemType, move.id);
    const destinationId = move.newFolderKey
      ? newIds.get(move.newFolderKey)
      : move.destinationId;
    if (
      destinationId === undefined ||
      (destinationId === null && move.itemType !== 'directory')
    ) {
      throw new Error(
        'Choose an existing folder or a folder in this plan as the destination.',
      );
    }
    if (destinationId !== null) get('directory', destinationId);
    const key = libraryItemKey(move.itemType, move.id);
    const previous = requestedMoves.get(key);
    if (previous && previous.destinationId !== destinationId)
      throw new Error('An item has two destinations.');
    requestedMoves.set(key, { item, destinationId });
  }

  if (request.includeLinkedArtifacts) {
    for (const { item, destinationId } of [...requestedMoves.values()]) {
      if (item.itemType !== 'document') continue;
      for (const artifact of items.values()) {
        if (
          artifact.itemType === 'directory' ||
          artifact.itemType === 'document'
        )
          continue;
        if (
          artifact.primaryDocumentId !== item.id &&
          !artifact.documentIds?.includes(item.id)
        )
          continue;
        const key = libraryItemKey(artifact.itemType, artifact.id);
        const previous = requestedMoves.get(key);
        if (previous && previous.destinationId !== destinationId)
          throw new Error(
            'A shared artifact has two destinations. Choose its destination explicitly in a separate plan.',
          );
        requestedMoves.set(key, { item: artifact, destinationId });
      }
    }
  }

  const pendingFolderMoves = new Set(
    [...requestedMoves.values()]
      .filter(({ item }) => item.itemType === 'directory')
      .map(({ item }) => item.id),
  );
  function moveItem(item: LibraryItem, destinationId: string | null): void {
    if (item.parentId === destinationId) return;
    if (item.pending)
      throw new Error(`Wait for "${item.title}" to finish generating.`);
    const destinationPath = parentPath(destinationId);
    const isDirectory = item.itemType === 'directory';
    const from = isDirectory
      ? (item.path ?? '/')
      : sourceFolderPath(item.parentId);
    const to = isDirectory
      ? joinFolder(destinationPath, item.title)
      : destinationPath;
    const descendants = isDirectory
      ? folders().filter((folder) => isFolderInside(folder, from))
      : [];
    if (isDirectory) {
      if (destinationPath === from || destinationPath.startsWith(`${from}/`)) {
        throw new Error(`A folder cannot move into itself or a descendant.`);
      }
      assertFolderLocation(item.title, destinationId, to);
      for (const descendant of descendants) {
        const path = to + (descendant.path ?? '').slice(from.length);
        if (path.split('/').length - 1 > DIRECTORY_CONSTRAINTS.MAX_DEPTH) {
          throw new Error(`${path} would be nested too deeply.`);
        }
        items.set(libraryItemKey('directory', descendant.id), {
          ...descendant,
          path,
        });
      }
    }
    items.set(libraryItemKey(item.itemType, item.id), {
      ...item,
      parentId: destinationId,
      ...(isDirectory ? { path: to } : {}),
    });
    steps.push({
      entry: {
        operation: 'move',
        itemType: item.itemType,
        id: item.id,
        title: item.title,
        from,
        to,
      },
      item,
      destinationId,
      destinationPath,
      sourcePath: sourceFolderPath(item.parentId),
      ...(isDirectory ? { descendants } : {}),
    });
  }

  // Destinations move first. Re-read each item from the projected tree because
  // an earlier folder move may already have changed its path.
  while (pendingFolderMoves.size) {
    const size = pendingFolderMoves.size;
    for (const folderId of pendingFolderMoves) {
      const move = requestedMoves.get(libraryItemKey('directory', folderId));
      if (!move) continue;
      if (move.destinationId && pendingFolderMoves.has(move.destinationId))
        continue;
      moveItem(get('directory', folderId), move.destinationId);
      pendingFolderMoves.delete(folderId);
    }
    if (size === pendingFolderMoves.size)
      throw new Error('The folder moves form a cycle.');
  }
  for (const { item, destinationId } of requestedMoves.values()) {
    if (item.itemType !== 'directory') moveItem(item, destinationId);
  }

  const deleting = new Map<string, LibraryItem>();
  const addDelete = (item: LibraryItem) =>
    deleting.set(libraryItemKey(item.itemType, item.id), item);
  for (const entry of request.deletes) {
    const item = get(entry.itemType, entry.id);
    addDelete(item);
    if (item.itemType === 'directory' && item.path) {
      const path = item.path;
      const folderIds = new Set([
        item.id,
        ...folders()
          .filter((folder) => isFolderInside(folder, path))
          .map((folder) => folder.id),
      ]);
      for (const candidate of items.values()) {
        if (
          (candidate.itemType === 'directory' && folderIds.has(candidate.id)) ||
          (candidate.parentId && folderIds.has(candidate.parentId))
        )
          addDelete(candidate);
      }
    }
  }

  const deletedDocumentIds = new Set(
    [...deleting.values()]
      .filter((item) => item.itemType === 'document')
      .map((item) => item.id),
  );
  for (const item of items.values()) {
    if (
      item.primaryDocumentId &&
      deletedDocumentIds.has(item.primaryDocumentId)
    )
      addDelete(item);
  }

  for (const step of steps) {
    const { id: itemId, itemType } = step.entry;
    if (
      deleting.has(libraryItemKey(itemType, itemId)) ||
      (step.destinationId &&
        deleting.has(libraryItemKey('directory', step.destinationId)))
    ) {
      throw new Error(
        `"${step.entry.title}" or its destination would also be deleted.`,
      );
    }
    // Show the final location even if a parent moves in a later step.
    const final = get(itemType, itemId);
    const original = originalItems.get(libraryItemKey(itemType, itemId));
    if (original) {
      step.entry.from =
        original.path ??
        (original.parentId
          ? originalItems.get(libraryItemKey('directory', original.parentId))
              ?.path
          : undefined) ??
        '/';
    }
    step.entry.to = final.path ?? parentPath(final.parentId);
  }

  const deletionOrder = (item: LibraryItem) => {
    if (item.itemType === 'directory')
      return (
        DIRECTORY_CONSTRAINTS.MAX_DEPTH +
        3 -
        (item.path?.split('/').length ?? 0)
      );
    return item.itemType === 'document' ? 1 : 0;
  };
  for (const item of [...deleting.values()].sort(
    (left, right) => deletionOrder(left) - deletionOrder(right),
  )) {
    if (item.pending)
      throw new Error(
        `Wait for "${item.title}" to finish generating before deleting it.`,
      );
    steps.push({
      entry: {
        operation: 'delete',
        itemType: item.itemType,
        id: item.id,
        title: item.title,
        from: item.path ?? sourceFolderPath(item.parentId),
      },
      item,
      destinationId: null,
      destinationPath: '/',
      sourcePath: sourceFolderPath(item.parentId),
    });
  }

  if (!steps.length) throw new Error('There are no changes to apply.');
  if (
    steps.length > MAX_LIBRARY_CHANGES ||
    steps.some((step) => (step.descendants?.length ?? 0) > MAX_LIBRARY_CHANGES)
  ) {
    throw new Error(
      `This plan is too large. Choose up to ${MAX_LIBRARY_CHANGES} changes at a time.`,
    );
  }

  const plan = { request, steps };
  // Keep the serialized plan and its display entries within one document.
  if (Buffer.byteLength(JSON.stringify(plan), 'utf8') > 140_000) {
    throw new Error(
      'This plan is too large to preview. Choose a smaller set of changes.',
    );
  }
  return plan;
}
