import { useQuery } from '@tanstack/react-query';
import {
  collection,
  getDocs,
  limit,
  query,
  startAfter,
  where,
  type DocumentData,
  type Query,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { getClientDb } from '@studyforge/client-data/clientDb';
import type { DirectoryItemSummary } from '@shared-types';
import type { ILibraryItemRef } from './itemNavigation';
import { artifactSourceColorsSchema } from './sourceColors';

interface IDocumentArtifact
  extends ILibraryItemRef,
    Pick<DirectoryItemSummary, 'documentColor' | 'documentColors'> {
  generationStatus?: string;
}

const ARTIFACT_PAGE_SIZE = 50;

async function readDocumentArtifacts(artifacts: Query<DocumentData>) {
  const snapshots: QueryDocumentSnapshot<DocumentData>[] = [];
  let cursor: QueryDocumentSnapshot<DocumentData> | undefined;

  do {
    const page = await getDocs(
      cursor
        ? query(artifacts, startAfter(cursor), limit(ARTIFACT_PAGE_SIZE))
        : query(artifacts, limit(ARTIFACT_PAGE_SIZE)),
    );
    snapshots.push(...page.docs);
    cursor =
      page.size === ARTIFACT_PAGE_SIZE ? page.docs[page.size - 1] : undefined;
  } while (cursor);

  return snapshots;
}

/** Quizzes and flashcard sets generated from one document, for the reader's "Study this" list. */
export function useDocumentArtifacts(
  userId: string | undefined,
  documentId: string | undefined,
) {
  return useQuery({
    queryKey: ['documentArtifacts', userId ?? '', documentId ?? ''],
    enabled: Boolean(userId && documentId),
    queryFn: async (): Promise<IDocumentArtifact[]> => {
      if (!userId || !documentId) return [];
      const db = getClientDb();
      const [quizzes, flashcardSets] = await Promise.all([
        readDocumentArtifacts(
          query(
            collection(db, 'users', userId, 'quizzes'),
            where('documentId', '==', documentId),
          ),
        ),
        readDocumentArtifacts(
          query(
            collection(db, 'users', userId, 'flashcardSets'),
            where('documentId', '==', documentId),
          ),
        ),
      ]);
      const toRef =
        (itemType: 'quiz' | 'flashcard') =>
        (snapshot: QueryDocumentSnapshot<DocumentData>) => {
          const data = snapshot.data();
          return {
            ...artifactSourceColorsSchema.parse(data),
            itemType,
            id: snapshot.id,
            title:
              typeof data.title === 'string'
                ? data.title
                : itemType === 'quiz'
                  ? 'Quiz'
                  : 'Flashcards',
            directoryId:
              typeof data.directoryId === 'string'
                ? data.directoryId
                : undefined,
            generationStatus:
              typeof data.generationStatus === 'string'
                ? data.generationStatus
                : undefined,
          };
        };
      return [
        ...quizzes.map(toRef('quiz')),
        ...flashcardSets.map(toRef('flashcard')),
      ];
    },
  });
}
