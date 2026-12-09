import { useMemo } from 'react';
import { Clock, Folder, TrendingUp } from 'lucide-react';
import type { Directory, DirectoryTreeNode } from '@shared-types';
import { Button } from '../../../components/ui/Button';
import { useAuth } from '../../../contexts/AuthContext';
import { getLibraryDirectoryShortcuts } from '../../../utils/libraryDirectoryHistory';

interface ILibraryDirectoryShortcuts {
  tree: DirectoryTreeNode[] | undefined;
  onSelectDirectory: (directoryId: string, directoryName: string) => void;
}

export const LibraryDirectoryShortcuts = ({
  tree,
  onSelectDirectory,
}: ILibraryDirectoryShortcuts) => {
  const { user } = useAuth();
  const userId = user?.uid;
  const shortcuts = useMemo(
    () => (userId && tree ? getLibraryDirectoryShortcuts(userId, tree) : null),
    [userId, tree],
  );

  if (
    !shortcuts ||
    (shortcuts.recent.length === 0 && shortcuts.frequent.length === 0)
  ) {
    return null;
  }

  const groups = [
    { label: 'Recently used', icon: Clock, directories: shortcuts.recent },
    {
      label: 'Frequently used',
      icon: TrendingUp,
      directories: shortcuts.frequent,
    },
  ];

  return (
    <div className="grid gap-3 px-4 md:px-6 sm:grid-cols-2">
      {groups.map(
        ({ label, icon: Icon, directories }) =>
          directories.length > 0 && (
            <section
              key={label}
              className="min-w-0 rounded-lg border bg-card p-2"
            >
              <h2 className="flex items-center gap-2 px-2 py-1 text-sm font-semibold">
                <Icon
                  size={16}
                  className="text-muted-foreground"
                  aria-hidden="true"
                />
                {label}
              </h2>
              <ul>
                {directories.map((directory: Directory) => (
                  <li key={directory.id}>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="w-full justify-start gap-2 px-2 text-left"
                      onClick={() =>
                        onSelectDirectory(directory.id, directory.name)
                      }
                      title={directory.path}
                    >
                      <Folder
                        size={16}
                        className="shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <span className="truncate">{directory.name}</span>
                      {directory.parentId && (
                        <span className="min-w-0 shrink truncate text-xs text-muted-foreground">
                          {directory.path.slice(
                            0,
                            directory.path.lastIndexOf('/'),
                          )}
                        </span>
                      )}
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          ),
      )}
    </div>
  );
};
