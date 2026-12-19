import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Text } from '@studyforge/mobile-ui';
import {
  fetchVoiceStudyNotes,
  subscribeToVoiceStudyNotes,
  type INotesCursor,
  type INotesScope,
} from '@studyforge/client-data/voice-study/voiceStudyNotes';
import { formatLocalDateTime } from '@studyforge/client-data/dates';
import { useIsOnline } from '../../lib/network/online';
import { ItemRow } from '../shell/ui';

interface IVoiceStudyNotesList {
  userId: string;
  scope: INotesScope;
}

function voiceNotesListKey(
  userId: string,
  field: INotesScope['field'],
  id: string,
  after?: INotesCursor,
) {
  return ['voiceStudyNotes', userId, field, id, after] as const;
}

export function VoiceStudyNotesList({
  userId,
  scope: { field, id },
}: IVoiceStudyNotesList) {
  const client = useQueryClient();
  const router = useRouter();
  const online = useIsOnline();
  const [pages, setPages] = useState<(INotesCursor | undefined)[]>([undefined]);
  const [listenError, setListenError] = useState(false);
  const [listenerAttempt, setListenerAttempt] = useState(0);
  const after = pages[pages.length - 1];
  const page = useQuery({
    queryKey: voiceNotesListKey(userId, field, id, after),
    queryFn: () =>
      fetchVoiceStudyNotes({ userId, scope: { field, id }, after }),
    gcTime: 0,
  });

  useEffect(() => {
    if (!online) return;
    return subscribeToVoiceStudyNotes(
      { userId, scope: { field, id }, after },
      (data) => {
        setListenError(false);
        client.setQueryData(voiceNotesListKey(userId, field, id, after), data);
      },
      () => setListenError(true),
    );
  }, [after, client, field, id, listenerAttempt, online, userId]);

  if (page.isError || listenError) {
    return (
      <View className="gap-2">
        <Text tone="destructive">Could not load notes.</Text>
        <Button
          label="Try again"
          variant="secondary"
          disabled={!online}
          onPress={() => {
            setListenError(false);
            setListenerAttempt((attempt) => attempt + 1);
            void page.refetch();
          }}
        />
      </View>
    );
  }

  if (!page.data)
    return (
      <Text tone="muted">
        {online ? 'Loading notes…' : 'Reconnect to open Notes.'}
      </Text>
    );
  const { notes, next } = page.data;

  return (
    <View className="gap-2">
      {notes.length ? (
        notes.map((note) => (
          <ItemRow
            key={note.id}
            title={
              note.kind === 'scratchPad'
                ? `Scratch pad: ${note.heading}`
                : note.documentTitle
            }
            subtitle={
              note.kind === 'scratchPad'
                ? `${note.documentTitle} · ${formatLocalDateTime(note.endedAt)}`
                : formatLocalDateTime(note.endedAt)
            }
            icon="notes"
            onPress={() =>
              router.push({ pathname: '/note/[id]', params: { id: note.id } })
            }
          />
        ))
      ) : (
        <Text tone="muted">No notes yet.</Text>
      )}
      <View className="flex-row flex-wrap gap-2">
        {pages.length > 1 ? (
          <Button
            label="Newer notes"
            variant="secondary"
            disabled={!online}
            onPress={() => setPages((current) => current.slice(0, -1))}
          />
        ) : null}
        {next ? (
          <Button
            label="Older notes"
            variant="secondary"
            disabled={!online}
            onPress={() => setPages((current) => [...current, next])}
          />
        ) : null}
      </View>
    </View>
  );
}
