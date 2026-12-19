import { useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Heading,
  Screen,
  ScreenHeader,
  Text,
} from '@studyforge/mobile-ui';
import {
  deleteVoiceStudyNote,
  fetchVoiceStudyNote,
} from '@studyforge/client-data/voice-study/voiceStudyNotes';
import { readVoiceTranscript } from '@studyforge/client-data/voice-study/voiceTranscript';
import { formatLocalDateTime } from '@studyforge/client-data/dates';
import { useIsOnline } from '../../lib/network/online';
import { useAuthUser } from '../auth/hooks/useAuthUser';
import { BackOrMenuButton } from '../shell/HeaderButtons';
import { Sheet } from '../shell/ui';

export function VoiceStudyNoteScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useAuthUser();
  const userId = user?.uid;
  const online = useIsOnline();
  const client = useQueryClient();
  const [confirmDelete, setConfirmDelete] = useState(false);

  const queryKey = ['voiceStudyNote', userId, id] as const;
  const query = useQuery({
    queryKey,
    queryFn: () =>
      userId && typeof id === 'string' ? fetchVoiceStudyNote(userId, id) : null,
    enabled: Boolean(userId && typeof id === 'string'),
    gcTime: 0,
  });
  const note = query.data;
  const paragraphs = useMemo(
    () => (note ? readVoiceTranscript(note.html) : []),
    [note],
  );
  const deletion = useMutation({
    mutationFn: () => {
      if (!userId || !note) throw new Error('Note unavailable.');
      return deleteVoiceStudyNote(userId, note.id);
    },
    onSuccess: () => {
      client.setQueryData(queryKey, null);
      void client.invalidateQueries({ queryKey: ['voiceStudyNotes', userId] });
      setConfirmDelete(false);
      if (router.canGoBack()) router.back();
      else router.replace('/library');
    },
  });

  return (
    <Screen className="pt-0">
      <ScreenHeader title="Notes" leading={<BackOrMenuButton />} />
      <ScrollView contentContainerStyle={{ paddingBottom: 32 }}>
        {query.isError ? (
          <View className="gap-2">
            <Text tone="destructive">Could not open this note.</Text>
            <Button
              label="Try again"
              variant="secondary"
              disabled={!online}
              onPress={() => void query.refetch()}
            />
          </View>
        ) : note ? (
          <View className="gap-4">
            <Heading level={1}>
              {note.kind === 'scratchPad'
                ? `Scratch pad: ${note.heading}`
                : 'Voice Study transcript'}
            </Heading>
            <Text tone="muted">
              {note.documentTitle} · {formatLocalDateTime(note.endedAt)}
            </Text>
            <View className="flex-row flex-wrap gap-2">
              <Button
                label="Open source document"
                variant="secondary"
                onPress={() =>
                  router.push({
                    pathname: '/document/[id]',
                    params: { id: note.documentId },
                  })
                }
              />
              <Button
                label="Delete note"
                variant="ghost"
                disabled={!online}
                onPress={() => {
                  deletion.reset();
                  setConfirmDelete(true);
                }}
              />
            </View>
            {paragraphs.map((paragraph, index) => (
              <Text key={index}>
                {paragraph.map(({ text, strong }, partIndex) =>
                  strong ? (
                    <Text key={partIndex} className="font-sans-semibold">
                      {text}
                    </Text>
                  ) : (
                    text
                  ),
                )}
              </Text>
            ))}
          </View>
        ) : (
          <Text tone="muted">
            {query.isPending
              ? online
                ? 'Loading note…'
                : 'Reconnect to open this note.'
              : 'This note is no longer available.'}
          </Text>
        )}
      </ScrollView>
      <Sheet
        visible={confirmDelete}
        title="Delete note?"
        onClose={() => {
          if (!deletion.isPending) setConfirmDelete(false);
        }}
      >
        <View className="gap-3">
          <Text>
            {note?.kind === 'scratchPad'
              ? 'This permanently deletes your saved answers for this scratch pad.'
              : 'This permanently deletes the saved Voice Study transcript.'}
          </Text>
          {deletion.isError ? (
            <Text tone="destructive">Could not delete the note.</Text>
          ) : null}
          <Button
            label={deletion.isPending ? 'Deleting…' : 'Delete note'}
            variant="destructive"
            disabled={deletion.isPending || !online}
            onPress={() => deletion.mutate()}
          />
        </View>
      </Sheet>
    </Screen>
  );
}
