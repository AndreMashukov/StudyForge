import React, { useMemo } from 'react';
import { useSelector, useDispatch } from 'react-redux';
import {
  ChevronRight,
  ChevronDown,
  Folder,
  FolderOpen,
  Plus,
  MoreVertical,
  Loader2,
} from 'lucide-react';
import { IDirectoryTree, IDirectoryTreeNodeProps } from './IDirectoryTree';
import { useGetDirectoryTreeQuery } from '../../store/api/Directory/DirectoryApi';
import { Spinner } from '../ui/Spinner';
import {
  selectSelectedDirectoryId,
  setSelectedDirectory,
} from '../../store/slices/directorySlice';
import { cn } from '../../lib/utils';
import { Button } from '../ui/Button';

const DirectoryTreeNode: React.FC<IDirectoryTreeNodeProps> = ({
  node,
  expandedDirectoryIds,
  onSelect,
  onToggleExpand,
  onContextMenu,
}) => {
  const { id, name, color, documentCount } = node.directory;
  const isSelected = useSelector(selectSelectedDirectoryId) === id;
  const hasChildren = node.children.length > 0;
  const isExpanded = hasChildren && expandedDirectoryIds.has(id);
  const FolderIcon = isExpanded ? FolderOpen : Folder;

  return (
    <div>
      <div
        className={cn(
          'group flex items-center rounded hover:bg-muted/50 transition-colors',
          isSelected && 'bg-primary/10 hover:bg-primary/15',
        )}
        onContextMenu={(event) => onContextMenu(event, id, name)}
      >
        {hasChildren ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7 shrink-0 text-muted-foreground"
            onClick={() => onToggleExpand(id)}
            aria-expanded={isExpanded}
            aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${name}`}
          >
            {isExpanded ? (
              <ChevronDown className="w-4 h-4" aria-hidden="true" />
            ) : (
              <ChevronRight className="w-4 h-4" aria-hidden="true" />
            )}
          </Button>
        ) : (
          <span className="w-7 shrink-0" />
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={cn(
            'min-w-0 flex-1 justify-start gap-2 px-1',
            isSelected && 'font-medium',
          )}
          aria-current={isSelected ? 'page' : undefined}
          onClick={() => onSelect(id, name)}
        >
          <FolderIcon
            className={cn(
              'w-4 h-4 shrink-0',
              color ? `text-${color}-500` : 'text-muted-foreground',
            )}
            aria-hidden="true"
          />
          <span className="flex-1 truncate text-left">{name}</span>
          {documentCount > 0 && (
            <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
              {documentCount}
              <span className="sr-only"> documents</span>
            </span>
          )}
        </Button>

        {/* Action buttons (simplified for now - will add context menu later) */}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="w-6 h-6 shrink-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
          aria-label={`Open ${name}`}
          onClick={(event) => onContextMenu(event, id, name)}
        >
          <MoreVertical className="w-4 h-4" aria-hidden="true" />
        </Button>
      </div>

      {/* Render children if expanded */}
      {isExpanded && (
        <div className="ml-4">
          {node.children.map((child) => (
            <DirectoryTreeNode
              key={child.directory.id}
              node={child}
              expandedDirectoryIds={expandedDirectoryIds}
              onSelect={onSelect}
              onToggleExpand={onToggleExpand}
              onContextMenu={onContextMenu}
            />
          ))}
        </div>
      )}
    </div>
  );
};

export const DirectoryTree: React.FC<IDirectoryTree> = ({
  className,
  expandedDirectoryIds,
  onToggleExpand,
  onSelectDirectory,
  onCreateDirectory,
}) => {
  const dispatch = useDispatch();
  const selectedDirectoryId = useSelector(selectSelectedDirectoryId);
  const { data, isLoading, isFetching, error } = useGetDirectoryTreeQuery();
  const expandedDirectories = useMemo(
    () => new Set(expandedDirectoryIds),
    [expandedDirectoryIds],
  );

  const handleSelect = (directoryId: string, directoryName: string) => {
    if (onSelectDirectory) {
      onSelectDirectory(directoryId, directoryName);
    } else {
      dispatch(setSelectedDirectory(directoryId));
    }
  };

  const handleContextMenu = (
    e: React.MouseEvent,
    directoryId: string,
    directoryName: string,
  ) => {
    e.preventDefault();
    handleSelect(directoryId, directoryName);
  };

  if (isLoading && !data) {
    return (
      <div className={cn('flex items-center justify-center p-8', className)}>
        <Spinner size="md" />
      </div>
    );
  }

  if (error) {
    return (
      <div className={cn('p-4 text-sm text-destructive', className)}>
        Failed to load directories
      </div>
    );
  }

  if (!data || data.tree.length === 0) {
    return (
      <div className={cn('p-4', className)}>
        <div className="text-sm text-muted-foreground text-center mb-4">
          No folders yet
        </div>
        <Button
          onClick={() => onCreateDirectory?.(selectedDirectoryId)}
          variant="outline"
          size="sm"
          className="w-full"
        >
          <Plus className="w-4 h-4 mr-2" />
          Create First Folder
        </Button>
      </div>
    );
  }

  return (
    <div className={cn('py-2 relative', className)}>
      {isFetching && data && (
        <Loader2
          className="absolute top-2 right-2 h-3.5 w-3.5 animate-spin text-muted-foreground"
          aria-label="Refreshing"
        />
      )}

      {/* Root directory option */}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className={cn(
          'mb-2 w-full justify-start gap-2 pl-7',
          !selectedDirectoryId && 'bg-primary/10 hover:bg-primary/15',
        )}
        aria-current={!selectedDirectoryId ? 'page' : undefined}
        onClick={() => {
          if (onSelectDirectory) {
            onSelectDirectory(null);
          } else {
            dispatch(setSelectedDirectory(null));
          }
        }}
      >
        <Folder className="w-4 h-4 text-muted-foreground" aria-hidden="true" />
        Root
      </Button>

      {/* Directory tree */}
      {data.tree.map((node) => (
        <DirectoryTreeNode
          key={node.directory.id}
          node={node}
          expandedDirectoryIds={expandedDirectories}
          onSelect={handleSelect}
          onToggleExpand={onToggleExpand}
          onContextMenu={handleContextMenu}
        />
      ))}

      {/* Create new folder button - creates subfolder if a directory is selected */}
      <div className="mt-4 px-2">
        <Button
          onClick={() => onCreateDirectory?.(selectedDirectoryId)}
          variant="ghost"
          size="sm"
          className="w-full justify-start"
        >
          <Plus className="w-4 h-4 mr-2" />
          {selectedDirectoryId ? 'New Subfolder' : 'New Folder'}
        </Button>
      </div>
    </div>
  );
};
