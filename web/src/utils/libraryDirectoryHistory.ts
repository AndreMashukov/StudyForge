import type { Directory, DirectoryTreeNode } from '@shared-types';
import { z } from 'zod';

const STORAGE_KEY = 'sf-library-directory-visits';
const SHORTCUT_LIMIT = 5;

const directoryVisitsSchema = z.array(
  z.object({
    directoryId: z.string().min(1),
    count: z.number().int().positive(),
  }),
);

function readDirectoryVisits(userId: string) {
  try {
    const raw = window.localStorage.getItem(`${STORAGE_KEY}:${userId}`);
    const result = directoryVisitsSchema.safeParse(raw ? JSON.parse(raw) : []);
    return result.success ? result.data : [];
  } catch {
    return [];
  }
}

export function recordLibraryDirectoryVisit(
  userId: string,
  directoryId: string,
): void {
  const visits = readDirectoryVisits(userId);
  const previousVisit = visits.find(
    (visit) => visit.directoryId === directoryId,
  );
  const nextVisits = [
    { directoryId, count: (previousVisit?.count ?? 0) + 1 },
    ...visits.filter((visit) => visit.directoryId !== directoryId),
  ];

  try {
    window.localStorage.setItem(
      `${STORAGE_KEY}:${userId}`,
      JSON.stringify(nextVisits),
    );
  } catch {
    // The Library still works in browsers that restrict storage.
  }
}

export function getLibraryDirectoryShortcuts(
  userId: string,
  tree: DirectoryTreeNode[],
) {
  const directories = new Map<string, Directory>();
  function indexDirectories(nodes: DirectoryTreeNode[]): void {
    for (const { directory, children } of nodes) {
      if (directory.userId === userId) {
        directories.set(directory.id, directory);
      }
      indexDirectories(children);
    }
  }
  indexDirectories(tree);

  const visits = readDirectoryVisits(userId).flatMap(
    ({ directoryId, count }) => {
      const directory = directories.get(directoryId);
      return directory ? [{ directory, count }] : [];
    },
  );

  return {
    recent: visits.slice(0, SHORTCUT_LIMIT).map(({ directory }) => directory),
    frequent: visits
      .filter(({ count }) => count > 1)
      .sort((left, right) => right.count - left.count)
      .slice(0, SHORTCUT_LIMIT)
      .map(({ directory }) => directory),
  };
}
