import {
  FieldPath,
  type DocumentSnapshot,
  type Query,
  type QuerySnapshot,
  type Transaction,
} from 'firebase-admin/firestore';
import {
  librarySearchRecordSchema,
  type AgentReferencedItemType,
} from '@shared-types';
import { FirestorePaths } from '@study-forge/backend-core/lib/firestore-paths';
import { type LibraryItem } from './library-change-plan';

export const libraryCollections = {
  directory: FirestorePaths.directories,
  document: FirestorePaths.documents,
  quiz: FirestorePaths.quizzes,
  flashcard: FirestorePaths.flashcardSets,
  slideDeck: FirestorePaths.slideDecks,
  diagramQuiz: FirestorePaths.diagramQuizzes,
  sequenceQuiz: FirestorePaths.sequenceQuizzes,
  matchQuiz: FirestorePaths.matchQuizzes,
} satisfies Record<AgentReferencedItemType, typeof FirestorePaths.documents>;

export const libraryItemTypes = Object.keys(libraryCollections).filter(
  (key): key is AgentReferencedItemType =>
    Object.hasOwn(libraryCollections, key),
);
export const libraryArtifactTypes = libraryItemTypes.filter(
  (key) => key !== 'directory' && key !== 'document',
);

export function libraryProposalRef(
  userId: string,
  threadId: string,
  proposalId: string,
) {
  return FirestorePaths.agentThread(userId, threadId)
    .collection('libraryProposals')
    .doc(proposalId);
}

export function toReviewedLibraryItem(
  itemType: AgentReferencedItemType,
  snapshot: DocumentSnapshot,
): LibraryItem | null {
  const data = snapshot.data();
  if (!data) return null;
  const rawTitle = itemType === 'directory' ? data.name : data.title;
  const parentId = itemType === 'directory' ? data.parentId : data.directoryId;
  const version = snapshot.updateTime;
  const documentIds = Array.isArray(data.documentIds)
    ? data.documentIds.filter((id): id is string => typeof id === 'string')
    : [];
  return {
    id: snapshot.id,
    itemType,
    title: typeof rawTitle === 'string' && rawTitle ? rawTitle : 'Untitled',
    parentId: typeof parentId === 'string' && parentId ? parentId : null,
    version:
      itemType !== 'directory' && version
        ? `${version.seconds}:${version.nanoseconds}`
        : '',
    ...(itemType === 'directory' && typeof data.path === 'string'
      ? { path: data.path }
      : {}),
    ...(typeof data.documentId === 'string'
      ? { primaryDocumentId: data.documentId }
      : {}),
    ...(documentIds.length ? { documentIds } : {}),
    ...(data.generationStatus === 'pending' ? { pending: true } : {}),
  };
}

function reviewedItems(
  itemType: AgentReferencedItemType,
  snapshot: QuerySnapshot,
): LibraryItem[] {
  return snapshot.docs.flatMap((doc) => {
    const item = toReviewedLibraryItem(itemType, doc);
    return item ? [item] : [];
  });
}

export async function readLibraryForChanges(
  userId: string,
  transaction?: Transaction,
): Promise<LibraryItem[]> {
  const groups = await Promise.all(
    libraryItemTypes.map(async (itemType) => {
      const fields =
        itemType === 'directory'
          ? ['name', 'parentId', 'path']
          : [
              'title',
              'directoryId',
              'documentId',
              'documentIds',
              'generationStatus',
            ];
      const query = libraryCollections[itemType](userId).select(...fields);
      return reviewedItems(
        itemType,
        await (transaction ? transaction.get(query) : query.get()),
      );
    }),
  );
  return groups.flat();
}

export async function listReviewedDescendants(
  userId: string,
  path: string,
  transaction: Transaction,
): Promise<LibraryItem[]> {
  const snapshot = await transaction.get(
    FirestorePaths.directories(userId)
      .where('path', '>=', `${path}/`)
      .where('path', '<', `${path}0`)
      .select('name', 'parentId', 'path'),
  );
  return reviewedItems('directory', snapshot);
}

const MATCH_LIMIT = 60;
const SCAN_LIMIT = 2000;

async function scanDocuments(query: Query) {
  return query
    .orderBy(FieldPath.documentId())
    .limit(SCAN_LIMIT + 1)
    .get();
}

function normalized(value: string): string {
  return value.normalize('NFKC').toLowerCase();
}

export async function findLibraryDocuments(
  userId: string,
  topic: string,
  relatedTerms: string[],
) {
  const collection = FirestorePaths.documents(userId);
  const searchRecords = collection.parent.collection('searchRecords');
  const [documents, indexed, folders] = await Promise.all([
    scanDocuments(
      collection.select(
        'title',
        'description',
        'directoryId',
        'generationStatus',
      ),
    ),
    scanDocuments(searchRecords.where('itemType', '==', 'document')),
    FirestorePaths.directories(userId).select('path').get(),
  ]);
  const paths = new Map(
    folders.docs.map((folder) => [folder.id, folder.get('path')]),
  );
  const records = new Map(
    indexed.docs.flatMap((doc) => {
      const record = librarySearchRecordSchema.safeParse(doc.data());
      return record.success && !record.data.deleted
        ? [[record.data.sourceId, record.data] as const]
        : [];
    }),
  );
  const query = normalized(topic);
  const related = relatedTerms.map(normalized);
  const terms = query.match(/[\p{L}\p{N}][\p{L}\p{N}+#.]*/gu) ?? [query];
  const hits = documents.docs
    .slice(0, SCAN_LIMIT)
    .flatMap((doc) => {
      const document = toReviewedLibraryItem('document', doc);
      if (!document) return [];
      const description =
        typeof doc.get('description') === 'string'
          ? String(doc.get('description'))
          : '';
      const record = records.get(doc.id);
      const title = normalized(document.title);
      const details = normalized(description);
      const body = normalized(record?.text ?? '');
      const relatedMatch = related.find(
        (term) =>
          title.includes(term) || details.includes(term) || body.includes(term),
      );
      const score = title.includes(query)
        ? 4
        : details.includes(query)
          ? 3
          : body.includes(query)
            ? 2
            : terms.every((term) =>
                  `${title} ${details} ${body}`.includes(term),
                )
              ? 1
              : relatedMatch
                ? 1
                : 0;
      if (!score) return [];
      const matchAt = Math.max(
        0,
        body.indexOf(query),
        relatedMatch ? body.indexOf(relatedMatch) : -1,
      );
      return [
        {
          id: doc.id,
          title: document.title,
          directoryId: document.parentId,
          folder: document.parentId ? paths.get(document.parentId) : '/',
          description: description.slice(0, 220),
          excerpt: (record?.text ?? '').slice(
            Math.max(0, matchAt - 50),
            matchAt + 180,
          ),
          score,
        },
      ];
    })
    .sort((left, right) => right.score - left.score);
  return {
    matches: hits.slice(0, MATCH_LIMIT),
    incomplete:
      hits.length > MATCH_LIMIT ||
      documents.size > SCAN_LIMIT ||
      indexed.size > SCAN_LIMIT ||
      documents.docs.some((doc) => {
        const record = records.get(doc.id);
        const status = doc.get('generationStatus');
        return (
          (!status || status === 'completed') &&
          (!record?.text || record.textTruncated === true)
        );
      }),
  };
}
