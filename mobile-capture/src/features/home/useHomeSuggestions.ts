import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  buildGroupedFlashcardFailures,
  fetchFlashcardStudySessionsPage,
  getHiddenFailureGroupKeys,
} from '@studyforge/client-data/statisticsFirestore';
import { queryKeys } from '../../lib/api/queryKeys';
import { getRecentlyOpened } from '../../lib/storage/recentlyOpened';
import { useDirectoryItems } from '../library/libraryData';
import type { ILibraryItemRef } from '../library/itemNavigation';
import {
  getDocumentSourceColor,
  getRecentItemSourceColors,
} from '../library/sourceColors';

export interface IHomeSuggestion {
  key: 'continue' | 'review' | 'capture';
  label: string;
  title: string;
  item: ILibraryItemRef;
  accentColors?: string[];
}

/** Statistics failure groups from the last 30 days, grouped per flashcard set. */
export function summarizeMissedSets(
  failures: Array<{ flashcardSetId: string; flashcardSetTitle?: string }>,
): Array<{ flashcardSetId: string; title: string; missed: number }> {
  const bySet = new Map<
    string,
    { flashcardSetId: string; title: string; missed: number }
  >();
  for (const failure of failures) {
    const entry = bySet.get(failure.flashcardSetId) ?? {
      flashcardSetId: failure.flashcardSetId,
      title: failure.flashcardSetTitle ?? 'Flashcards',
      missed: 0,
    };
    entry.missed += 1;
    bySet.set(failure.flashcardSetId, entry);
  }
  return [...bySet.values()].sort(
    (a, b) => b.missed - a.missed || a.title.localeCompare(b.title),
  );
}

/**
 * A creation time in milliseconds, or 0 when it cannot be read. Directory
 * items are restored from the persisted query cache as JSON, so a Firestore
 * Timestamp may arrive as a plain `{ seconds, nanoseconds }` object without
 * its methods; calling `toMillis()` on it crashed the home screen.
 */
export function toMillis(value: unknown): number {
  if (typeof value === 'string') return Date.parse(value) || 0;
  if (value instanceof Date) return value.getTime();
  if (typeof value !== 'object' || value === null) return 0;
  if ('toMillis' in value && typeof value.toMillis === 'function') {
    const millis: unknown = value.toMillis();
    return typeof millis === 'number' ? millis : 0;
  }
  if ('seconds' in value && typeof value.seconds === 'number') {
    const nanos =
      'nanoseconds' in value && typeof value.nanoseconds === 'number'
        ? value.nanoseconds
        : 0;
    return value.seconds * 1000 + Math.floor(nanos / 1_000_000);
  }
  return 0;
}

function isoDaysAgo(days: number): string {
  const date = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/**
 * Home cards from data that already exists (decision 8): last opened document on
 * this device, the flashcard set with the most missed cards, and the newest capture.
 */
export function useHomeSuggestions(
  userId: string | undefined,
  defaultDirectoryId: string | null,
  active: boolean,
): IHomeSuggestion[] {
  const missedQuery = useQuery({
    queryKey: queryKeys.missedFlashcards(userId ?? ''),
    enabled: Boolean(userId) && active,
    staleTime: 10 * 60_000,
    queryFn: async () => {
      if (!userId) return [];
      const [page, hidden] = await Promise.all([
        fetchFlashcardStudySessionsPage(userId, { startDate: isoDaysAgo(30) }),
        getHiddenFailureGroupKeys(userId),
      ]);
      const failures = await buildGroupedFlashcardFailures(
        userId,
        page.sessions,
        hidden,
      );
      return summarizeMissedSets(failures);
    },
  });
  const captureItems = useDirectoryItems(userId, defaultDirectoryId, active);

  return useMemo(() => {
    const suggestions: IHomeSuggestion[] = [];
    const lastDocument = getRecentlyOpened().find(
      (item) => item.itemType === 'document',
    );
    if (lastDocument) {
      suggestions.push({
        key: 'continue',
        label: 'Continue reading',
        title: lastDocument.title,
        accentColors: getRecentItemSourceColors(
          'document',
          lastDocument.id,
          lastDocument.accentColors,
        ),
        item: {
          itemType: 'document',
          id: lastDocument.id,
          title: lastDocument.title,
          directoryId: lastDocument.directoryId,
        },
      });
    }
    const topMissed = missedQuery.data?.[0];
    if (topMissed) {
      suggestions.push({
        key: 'review',
        label: `Review ${topMissed.missed} missed card${topMissed.missed === 1 ? '' : 's'}`,
        title: topMissed.title,
        item: {
          itemType: 'flashcard',
          id: topMissed.flashcardSetId,
          title: topMissed.title,
        },
      });
    }
    const newest = [...(captureItems.data ?? [])]
      .filter((item) => item.itemType === 'document')
      .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt))[0];
    if (newest) {
      suggestions.push({
        key: 'capture',
        label: 'New capture',
        title: newest.title,
        accentColors: [getDocumentSourceColor(newest.sourceId, newest.color)],
        item: {
          itemType: 'document',
          id: newest.sourceId,
          title: newest.title,
          directoryId: newest.directoryId,
        },
      });
    }
    return suggestions;
    // getRecentlyOpened reads MMKV; recompute when the screen becomes active again.
  }, [missedQuery.data, captureItems.data, active]);
}
