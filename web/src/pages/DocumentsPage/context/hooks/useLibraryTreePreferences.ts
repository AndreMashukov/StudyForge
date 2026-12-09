import { useState } from 'react';
import { z } from 'zod';

const treePreferencesSchema = z.object({
  isCollapsed: z.boolean(),
  expandedDirectoryIds: z.array(z.string()),
});

type TreePreferences = z.infer<typeof treePreferencesSchema>;

export interface ILibraryTreePreferences extends TreePreferences {
  handleToggleTree: () => void;
  handleToggleDirectory: (directoryId: string) => void;
}

const defaultPreferences: TreePreferences = {
  isCollapsed: false,
  expandedDirectoryIds: [],
};

function readTreePreferences(storageKey: string): TreePreferences {
  try {
    const raw = window.localStorage.getItem(storageKey);
    const result = treePreferencesSchema.safeParse(
      raw ? JSON.parse(raw) : null,
    );
    return result.success ? result.data : defaultPreferences;
  } catch {
    return defaultPreferences;
  }
}

export function useLibraryTreePreferences(
  userId: string | undefined,
): ILibraryTreePreferences {
  const storageKey = userId ? `sf-library-tree:${userId}` : null;
  const [preferences, setPreferences] = useState(() =>
    storageKey ? readTreePreferences(storageKey) : defaultPreferences,
  );

  function savePreferences(next: TreePreferences): void {
    setPreferences(next);
    if (storageKey) {
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // The current view remains usable when storage is unavailable.
      }
    }
  }

  function handleToggleTree(): void {
    savePreferences({ ...preferences, isCollapsed: !preferences.isCollapsed });
  }

  function handleToggleDirectory(directoryId: string): void {
    const expandedDirectoryIds = preferences.expandedDirectoryIds.includes(
      directoryId,
    )
      ? preferences.expandedDirectoryIds.filter((id) => id !== directoryId)
      : [...preferences.expandedDirectoryIds, directoryId];
    savePreferences({ ...preferences, expandedDirectoryIds });
  }

  return { ...preferences, handleToggleTree, handleToggleDirectory };
}
