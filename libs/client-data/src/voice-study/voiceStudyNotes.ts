import {
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  startAfter,
  where,
  writeBatch,
  type QueryConstraint,
  type QuerySnapshot,
} from 'firebase/firestore';
import {
  voiceStudyNoteMetadataSchema,
  type IVoiceStudyNoteSummary,
} from '@shared-types';
import { getClientDb } from '../clientDb';
import { userCollection } from '../firestorePaths';

const pageSize = 99;

export interface INotesScope {
  field: 'directoryId' | 'documentId';
  id: string;
}

export interface INotesCursor {
  id: string;
  endedAt: string;
}

export interface INotesListRequest {
  userId: string;
  scope: INotesScope;
  after?: INotesCursor;
}

export interface INotesPage {
  notes: IVoiceStudyNoteSummary[];
  next?: INotesCursor;
}

function listQuery({ userId, scope, after }: INotesListRequest) {
  const constraints: QueryConstraint[] = [
    where(scope.field, '==', scope.id),
    orderBy('endedAt', 'desc'),
    orderBy(documentId(), 'desc'),
    limit(pageSize + 1),
  ];
  if (after) constraints.push(startAfter(after.endedAt, after.id));
  return query(userCollection(userId, 'notes'), ...constraints);
}

function notesPage(snapshot: QuerySnapshot): INotesPage {
  const notes = snapshot.docs.slice(0, pageSize).map((entry) => ({
    ...voiceStudyNoteMetadataSchema.parse(entry.data()),
    id: entry.id,
  }));
  const last = notes[notes.length - 1];
  return {
    notes,
    ...(snapshot.size > pageSize &&
      last && { next: { id: last.id, endedAt: last.endedAt } }),
  };
}

export async function fetchVoiceStudyNotes(request: INotesListRequest) {
  return notesPage(await getDocs(listQuery(request)));
}

export function subscribeToVoiceStudyNotes(
  request: INotesListRequest,
  onUpdate: (page: INotesPage) => void,
  onError: (error: Error) => void,
) {
  return onSnapshot(
    listQuery(request),
    (snapshot) => {
      try {
        onUpdate(notesPage(snapshot));
      } catch (error) {
        onError(
          error instanceof Error ? error : new Error('Could not load notes.'),
        );
      }
    },
    onError,
  );
}

export async function fetchVoiceStudyNote(userId: string, id: string) {
  const note = doc(userCollection(userId, 'notes'), id);
  const metadata = await getDoc(note);
  if (!metadata.exists()) return null;
  const content = await getDoc(doc(note, 'noteContent', 'html'));
  const html: unknown = content.get('html');
  if (typeof html !== 'string') return null;
  return { ...voiceStudyNoteMetadataSchema.parse(metadata.data()), id, html };
}

export async function deleteVoiceStudyNote(userId: string, id: string) {
  const note = doc(userCollection(userId, 'notes'), id);
  const batch = writeBatch(getClientDb());
  batch.delete(note);
  batch.delete(doc(note, 'noteContent', 'html'));
  await batch.commit();
}
