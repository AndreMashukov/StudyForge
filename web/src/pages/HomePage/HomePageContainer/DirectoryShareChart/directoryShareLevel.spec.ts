import { describe, expect, it } from 'vitest';
import type {
  Directory,
  DirectoryTreeNode,
  InteractionStat,
} from '@shared-types';
import { directoryShareLevel } from './directoryShareLevel';

function node(
  id: string,
  name: string,
  children: DirectoryTreeNode[] = [],
): DirectoryTreeNode {
  return {
    directory: { id, name, parentId: null } as Directory,
    children,
  };
}

function stat(
  directoryId: string,
  date: string,
  totalSeconds: number,
  ownSeconds = 0,
): InteractionStat {
  return {
    id: `${directoryId}_${date}`,
    userId: 'u',
    directoryId,
    date,
    totalSeconds,
    ownSeconds,
    sessionCount: 1,
    byArtifactType: {
      document: 0,
      quiz: 0,
      flashcardSet: 0,
      slideDeck: 0,
      diagramQuiz: 0,
      sequenceQuiz: 0,
      matchQuiz: 0,
    },
  };
}

// AWS > Networking > VPC, AWS > IAM ; Python (leaf)
const tree = [
  node('aws', 'AWS', [
    node('net', 'Networking', [node('vpc', 'VPC')]),
    node('iam', 'IAM'),
  ]),
  node('py', 'Python'),
];
// aws total = 100 (own 10) = net 60 (own 20) + iam 30; net = own 20 + vpc 40
const stats = [
  stat('aws', '2026-11-13', 40, 10),
  stat('aws', '2026-11-14', 60, 0),
  stat('net', '2026-11-14', 60, 20),
  stat('vpc', '2026-11-14', 40, 40),
  stat('iam', '2026-11-14', 30, 30),
  stat('py', '2026-11-14', 50, 50),
];

describe('directoryShareLevel', () => {
  it('shows each top-level folder, summed over dates and sorted', () => {
    const { rows, path } = directoryShareLevel(stats, tree, null);
    expect(path).toEqual([]);
    expect(rows.map((r) => [r.directoryId, r.value])).toEqual([
      ['aws', 100],
      ['py', 50],
    ]);
  });
  it('lets a folder open only when a subfolder has activity', () => {
    const { rows } = directoryShareLevel(stats, tree, null);
    expect(rows.find((r) => r.directoryId === 'aws')?.canDrill).toBe(true);
    expect(rows.find((r) => r.directoryId === 'py')?.canDrill).toBe(false);
  });
  it('adds a "Directly in" slice so children add up to the folder total', () => {
    const { rows, path } = directoryShareLevel(stats, tree, 'aws');
    expect(path.map((c) => c.name)).toEqual(['AWS']);
    expect(rows.map((r) => [r.name, r.value])).toEqual([
      ['Networking', 60],
      ['IAM', 30],
      ['Directly in AWS', 10],
    ]);
    expect(rows.reduce((sum, r) => sum + r.value, 0)).toBe(100);
    const own = rows.find((r) => r.isOwn);
    expect(own?.directoryId).toBe('own:aws');
    expect(own?.canDrill).toBe(false);
  });
  it('builds the breadcrumb three levels deep', () => {
    const { rows, path } = directoryShareLevel(stats, tree, 'net');
    expect(path.map((c) => c.name)).toEqual(['AWS', 'Networking']);
    expect(rows.map((r) => r.name)).toEqual(['VPC', 'Directly in Networking']);
  });
  it('drops zero-value and unknown (deleted) folders', () => {
    const { rows } = directoryShareLevel(
      [...stats, stat('gone', '2026-11-14', 999), stat('iam', '2026-11-15', 0)],
      tree,
      'aws',
    );
    expect(rows.some((r) => r.directoryId === 'gone')).toBe(false);
    expect(rows.find((r) => r.directoryId === 'iam')?.value).toBe(30);
  });
  it('falls back to the top level for an unknown folder id', () => {
    const { rows, path } = directoryShareLevel(stats, tree, 'missing');
    expect(path).toEqual([]);
    expect(rows.map((r) => r.directoryId)).toEqual(['aws', 'py']);
  });
  it('returns nothing for an opened folder with no activity', () => {
    expect(directoryShareLevel([], tree, 'aws').rows).toEqual([]);
  });
});
