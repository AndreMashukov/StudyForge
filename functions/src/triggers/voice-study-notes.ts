import {
  onDocumentDeleted,
  onDocumentWritten,
} from 'firebase-functions/v2/firestore';
import { deleteVoiceStudyNotes } from '@study-forge/backend-documents/voice-study-notes';

export const deleteNotesForRemovedDocument = onDocumentWritten(
  { document: 'users/{userId}/documents/{documentId}', retry: true },
  async ({ data, params }) => {
    if (!data?.before.exists || data.before.get('status') === 'deleted') return;
    if (data.after.exists && data.after.get('status') !== 'deleted') return;
    await deleteVoiceStudyNotes(params.userId, 'documentId', params.documentId);
  },
);

export const deleteNotesForRemovedDirectory = onDocumentDeleted(
  { document: 'users/{userId}/directories/{directoryId}', retry: true },
  async ({ params }) => {
    await deleteVoiceStudyNotes(
      params.userId,
      'directoryId',
      params.directoryId,
    );
  },
);
