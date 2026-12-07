import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IStudyPiece } from './studyClock';

const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 9, 12, 0, 0);

function piece(overrides: Partial<IStudyPiece> = {}): IStudyPiece {
  return {
    id: 'x:' + (overrides.startMs ?? T0),
    surface: 'player',
    artifactId: 'q1',
    artifactType: 'quiz',
    directoryId: 'vpc',
    startMs: T0,
    endMs: T0 + 10 * MIN,
    localDate: '2026-12-09',
    tzOffsetMin: 0,
    ...overrides,
  };
}

const store = new Map<string, Record<string, unknown>>();
const writes: {
  path: string;
  data: Record<string, unknown>;
  options?: unknown;
}[] = [];

vi.mock('firebase/firestore', () => ({
  FieldPath: class {
    constructor(...segments: string[]) {
      Object.assign(this, { segments });
    }
  },
  increment: (n: number) => ({ increment: n }),
  serverTimestamp: () => ({ serverTimestamp: true }),
  getDoc: async (ref: { path: string }) => ({
    exists: () => store.has(ref.path),
    data: () => store.get(ref.path),
  }),
  runTransaction: async (_db: unknown, fn: (tx: unknown) => Promise<void>) =>
    fn({
      get: async (ref: { path: string }) => ({
        exists: () => store.has(ref.path),
        data: () => store.get(ref.path),
      }),
      set: (
        ref: { path: string },
        data: Record<string, unknown>,
        options?: unknown,
      ) => {
        writes.push({ path: ref.path, data, options });
        if (ref.path.includes('/studyDays/')) store.set(ref.path, data);
      },
    }),
}));
vi.mock('./clientDb', () => ({ getClientDb: () => ({}) }));
vi.mock('./firestorePaths', () => ({
  directoryRef: (_u: string, id: string) => ({ path: `dir/${id}` }),
  interactionStatRef: (_u: string, id: string) => ({ path: `stat/${id}` }),
  studyDayRef: (_u: string, date: string) => ({ path: `/studyDays/${date}` }),
}));

import {
  planFolderStats,
  planStudyDayUpdate,
  recordStudyPiecesInFirestore,
} from './studyTimeMutations';

describe('planStudyDayUpdate', () => {
  it('adds new pieces and counts overlapping devices once', () => {
    const plan = planStudyDayUpdate(undefined, [
      piece({ id: 'a:1', startMs: T0, endMs: T0 + 40 * MIN }),
      piece({ id: 'b:1', startMs: T0 + 20 * MIN, endMs: T0 + 60 * MIN }),
    ]);
    expect(plan.totalSeconds).toBe(60 * 60);
    expect(plan.sessionCount).toBe(1);
    expect(plan.added).toHaveLength(2);
    expect(Object.keys(plan.pieceIds).sort()).toEqual(['a:1', 'b:1']);
  });

  it('skips pieces that were already counted', () => {
    const first = planStudyDayUpdate(undefined, [piece({ id: 'a:1' })]);
    const again = planStudyDayUpdate(
      { intervals: first.intervals, pieceIds: first.pieceIds },
      [
        piece({ id: 'a:1' }),
        piece({ id: 'a:2', startMs: T0 + 30 * MIN, endMs: T0 + 35 * MIN }),
      ],
    );
    expect(again.added.map((p) => p.id)).toEqual(['a:2']);
    expect(again.totalSeconds).toBe(10 * 60 + 5 * 60);
    expect(again.sessionCount).toBe(2);
  });

  it('keeps counting sessions across a day with several sittings', () => {
    const plan = planStudyDayUpdate(undefined, [
      piece({ id: 'a:1', startMs: T0, endMs: T0 + 5 * MIN }),
      piece({ id: 'a:2', startMs: T0 + 8 * MIN, endMs: T0 + 12 * MIN }),
      piece({
        id: 'a:3',
        startMs: T0 + 5 * 60 * MIN,
        endMs: T0 + 5 * 60 * MIN + 3 * MIN,
      }),
    ]);
    expect(plan.sessionCount).toBe(2);
  });

  it('forgets the oldest piece ids beyond the limit', () => {
    const many = Array.from({ length: 1600 }, (_, i) =>
      piece({
        id: `a:${i + 1}`,
        startMs: T0 + i * 1000,
        endMs: T0 + i * 1000 + 1000,
      }),
    );
    const plan = planStudyDayUpdate(undefined, many);
    expect(Object.keys(plan.pieceIds)).toHaveLength(1500);
    expect(plan.pieceIds['a:1600']).toBe(true);
    expect(plan.pieceIds['a:1']).toBeUndefined();
  });
});

describe('planFolderStats', () => {
  const chains = new Map([['vpc', ['vpc', 'net', 'aws']]]);

  it('credits the folder and every folder above it', () => {
    const stats = planFolderStats([piece()], chains);
    expect(stats.get('vpc')).toEqual({
      totalSeconds: 600,
      ownSeconds: 600,
      byArtifactType: { quiz: 600 },
    });
    expect(stats.get('aws')).toEqual({
      totalSeconds: 600,
      ownSeconds: 0,
      byArtifactType: { quiz: 600 },
    });
    expect([...stats.keys()].sort()).toEqual(['aws', 'net', 'vpc']);
  });

  it('adds pieces for the same folder and ignores ones without a folder', () => {
    const stats = planFolderStats(
      [
        piece(),
        piece({
          id: 'x:2',
          startMs: T0 + 20 * MIN,
          endMs: T0 + 25 * MIN,
          artifactType: 'flashcardSet',
        }),
        piece({ id: 'x:3', directoryId: undefined }),
      ],
      chains,
    );
    expect(stats.get('vpc')).toEqual({
      totalSeconds: 900,
      ownSeconds: 900,
      byArtifactType: { quiz: 600, flashcardSet: 300 },
    });
  });
});

describe('recordStudyPiecesInFirestore', () => {
  beforeEach(() => {
    store.clear();
    writes.length = 0;
    store.set('dir/vpc', { parentId: 'net' });
    store.set('dir/net', { parentId: 'aws' });
    store.set('dir/aws', { parentId: null });
  });

  it('writes the day and the folder totals once, even when sent twice', async () => {
    const pieces = [piece()];
    await recordStudyPiecesInFirestore('u1', pieces);
    const firstRun = writes.length;
    // the day, plus vpc, net and aws
    expect(firstRun).toBe(4);
    const day = writes.find((w) => w.path === '/studyDays/2026-12-09');
    expect(day?.data).toMatchObject({ totalSeconds: 600, sessionCount: 1 });

    await recordStudyPiecesInFirestore('u1', pieces);
    expect(writes.length).toBe(firstRun);
  });

  it('adds to folder totals with merge: true, because mergeFields would overwrite them', async () => {
    await recordStudyPiecesInFirestore('u1', [piece()]);
    const folders = writes.filter((w) => w.path.startsWith('stat/'));
    expect(folders).toHaveLength(3);
    for (const folder of folders) {
      expect(folder.options).toEqual({ merge: true });
      expect(folder.data.totalSeconds).toEqual({ increment: 600 });
    }
  });

  it('saves a local day at a time and does nothing for no pieces', async () => {
    await recordStudyPiecesInFirestore('u1', []);
    expect(writes).toHaveLength(0);
    await recordStudyPiecesInFirestore('u1', [
      piece({ id: 'x:1', localDate: '2026-12-09', directoryId: undefined }),
      piece({
        id: 'x:2',
        localDate: '2026-12-10',
        startMs: T0 + 24 * 60 * MIN,
        endMs: T0 + 24 * 60 * MIN + 5 * MIN,
        directoryId: undefined,
      }),
    ]);
    expect(writes.map((w) => w.path)).toEqual([
      '/studyDays/2026-12-09',
      '/studyDays/2026-12-10',
    ]);
  });
});
