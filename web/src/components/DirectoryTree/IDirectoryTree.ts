import { DirectoryTreeNode } from '@shared-types';

export interface IDirectoryTree {
  className?: string;
  expandedDirectoryIds: string[];
  onToggleExpand: (directoryId: string) => void;
  onSelectDirectory?: (
    directoryId: string | null,
    directoryName?: string,
  ) => void;
  onCreateDirectory?: (parentId: string | null) => void;
  onEditDirectory?: (directoryId: string) => void;
  onDeleteDirectory?: (directoryId: string) => void;
  onMoveDirectory?: (
    directoryId: string,
    targetParentId: string | null,
  ) => void;
}

export interface IDirectoryTreeNodeProps {
  node: DirectoryTreeNode;
  expandedDirectoryIds: ReadonlySet<string>;
  onSelect: (directoryId: string, directoryName: string) => void;
  onToggleExpand: (directoryId: string) => void;
  onContextMenu: (
    e: React.MouseEvent,
    directoryId: string,
    directoryName: string,
  ) => void;
}
