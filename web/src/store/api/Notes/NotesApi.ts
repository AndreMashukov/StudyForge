import type { IVoiceStudyNote } from '@shared-types';
import { auth } from '../../../config/firebase';
import {
  authRequiredError,
  customError,
  notFoundError,
} from '../../../services/firestoreReadUtils';
import {
  deleteVoiceStudyNote,
  fetchVoiceStudyNote,
  fetchVoiceStudyNotes,
  subscribeToVoiceStudyNotes,
  type INotesListRequest,
  type INotesPage,
} from '../../../services/voiceStudyNotes';
import { baseApi } from '../baseApi';

interface INoteRequest {
  userId: string;
  id: string;
}

const notesApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    listVoiceStudyNotes: builder.query<INotesPage, INotesListRequest>({
      async queryFn(request) {
        if (auth.currentUser?.uid !== request.userId)
          return authRequiredError();
        try {
          return { data: await fetchVoiceStudyNotes(request) };
        } catch {
          return customError('Could not load notes.');
        }
      },
      async onCacheEntryAdded(
        request,
        { cacheDataLoaded, cacheEntryRemoved, updateCachedData },
      ) {
        try {
          await cacheDataLoaded;
        } catch {
          return;
        }
        if (auth.currentUser?.uid !== request.userId) return;
        const unsubscribe = subscribeToVoiceStudyNotes(request, (page) => {
          if (auth.currentUser?.uid === request.userId)
            updateCachedData(() => page);
        });
        try {
          await cacheEntryRemoved;
        } finally {
          unsubscribe();
        }
      },
      keepUnusedDataFor: 0,
    }),
    getVoiceStudyNote: builder.query<IVoiceStudyNote, INoteRequest>({
      async queryFn({ userId, id }) {
        if (auth.currentUser?.uid !== userId) return authRequiredError();
        try {
          const note = await fetchVoiceStudyNote(userId, id);
          return note ? { data: note } : notFoundError('Note unavailable.');
        } catch {
          return customError('Could not load the note.');
        }
      },
      providesTags: (_note, _error, { userId, id }) => [
        { type: 'Note', id: `${userId}/${id}` },
      ],
      keepUnusedDataFor: 0,
    }),
    deleteVoiceStudyNote: builder.mutation<null, INoteRequest>({
      async queryFn({ userId, id }) {
        if (auth.currentUser?.uid !== userId) return authRequiredError();
        try {
          await deleteVoiceStudyNote(userId, id);
          return { data: null };
        } catch {
          return customError('Could not delete the note.');
        }
      },
      invalidatesTags: (_note, error, { userId, id }) =>
        error ? [] : [{ type: 'Note', id: `${userId}/${id}` }],
    }),
  }),
});

export const {
  useListVoiceStudyNotesQuery,
  useGetVoiceStudyNoteQuery,
  useDeleteVoiceStudyNoteMutation,
} = notesApi;
