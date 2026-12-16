import {
  subscribeToVoiceStudyNotes as subscribe,
  type INotesListRequest,
  type INotesPage,
} from '@studyforge/client-data/voice-study/voiceStudyNotes';
import { subscribeWithReconnect } from './firestoreReadUtils';

export {
  deleteVoiceStudyNote,
  fetchVoiceStudyNote,
  fetchVoiceStudyNotes,
  type INotesListRequest,
  type INotesPage,
  type INotesScope,
} from '@studyforge/client-data/voice-study/voiceStudyNotes';

export function subscribeToVoiceStudyNotes(
  request: INotesListRequest,
  onUpdate: (page: INotesPage) => void,
) {
  return subscribeWithReconnect((onError) =>
    subscribe(request, onUpdate, onError),
  );
}
