import type { DirectoryTreeNode, InteractionStat } from '@shared-types';

export const OWN_SLICE_PREFIX = 'own:';

export interface IDirectoryShareRow {
  /** A directory id, or `own:<directoryId>` for the folder's own materials. */
  directoryId: string;
  name: string;
  value: number;
  /** True when clicking the row can open a level below it. */
  canDrill: boolean;
  isOwn: boolean;
}

export interface IDirectoryShareCrumb {
  directoryId: string;
  name: string;
}

export interface IDirectoryShareLevel {
  rows: IDirectoryShareRow[];
  /** Ancestors from the top level down to the open folder (empty at the top). */
  path: IDirectoryShareCrumb[];
}

interface IIndexedNode {
  node: DirectoryTreeNode;
  path: IDirectoryShareCrumb[];
}

function indexTree(
  nodes: DirectoryTreeNode[],
  parentPath: IDirectoryShareCrumb[],
  index: Map<string, IIndexedNode>,
) {
  for (const node of nodes) {
    const path = [
      ...parentPath,
      { directoryId: node.directory.id, name: node.directory.name },
    ];
    index.set(node.directory.id, { node, path });
    indexTree(node.children, path, index);
  }
}

function positive(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

/**
 * Rows for one level of the Directory Share chart.
 *
 * `totalSeconds` of a folder already includes every folder below it, and
 * `ownSeconds` counts only materials stored directly in it. So inside a
 * folder, its children plus a "Directly in" slice add up to the folder total.
 */
export function directoryShareLevel(
  stats: InteractionStat[],
  tree: DirectoryTreeNode[],
  folderId: string | null,
): IDirectoryShareLevel {
  const index = new Map<string, IIndexedNode>();
  indexTree(tree, [], index);

  const totals = new Map<string, number>();
  const own = new Map<string, number>();
  for (const stat of stats) {
    if (positive(stat.totalSeconds))
      totals.set(
        stat.directoryId,
        (totals.get(stat.directoryId) ?? 0) + stat.totalSeconds,
      );
    if (positive(stat.ownSeconds))
      own.set(
        stat.directoryId,
        (own.get(stat.directoryId) ?? 0) + stat.ownSeconds,
      );
  }

  const open = folderId ? index.get(folderId) : undefined;
  const children = open ? open.node.children : tree;
  const rows: IDirectoryShareRow[] = [];

  for (const child of children) {
    const id = child.directory.id;
    const value = totals.get(id) ?? 0;
    if (!positive(value)) continue;
    rows.push({
      directoryId: id,
      name: child.directory.name,
      value,
      // Worth opening only when a subfolder has activity; a folder with just
      // its own materials would drill into a single 100% slice.
      canDrill: child.children.some((grandchild) =>
        positive(totals.get(grandchild.directory.id) ?? 0),
      ),
      isOwn: false,
    });
  }

  if (open) {
    const ownValue = own.get(open.node.directory.id) ?? 0;
    if (positive(ownValue))
      rows.push({
        directoryId: `${OWN_SLICE_PREFIX}${open.node.directory.id}`,
        name: `Directly in ${open.node.directory.name}`,
        value: ownValue,
        canDrill: false,
        isOwn: true,
      });
  }

  rows.sort((a, b) => b.value - a.value);
  return { rows, path: open ? open.path : [] };
}
