import { useState } from 'react';
import { View } from 'react-native';
import { Button, Text } from '@studyforge/mobile-ui';
import {
  DOCUMENT_VOICE_MAX_DURATION_SECONDS,
  DOCUMENT_VOICE_QUIZ_LENGTH,
  documentBlockText,
  type IDocumentBlock,
} from '@shared-types';
import { findVoiceSection } from '@studyforge/client-data/voice-study/voiceSectionMatching';
import { OFFLINE_MESSAGE, useIsOnline } from '../../lib/network/online';
import { Sheet } from '../shell/ui';
import { useMobileVoiceStudy } from './useMobileVoiceStudy';

interface IVoiceStudyPanel {
  documentId: string;
  title: string;
  headings: Array<{ block: IDocumentBlock; index: number }>;
  onStart: () => void;
  onReviewSection: (index: number) => void;
}

export function VoiceStudyPanel({
  documentId,
  title,
  headings,
  onStart,
  onReviewSection,
}: IVoiceStudyPanel) {
  const [visible, setVisible] = useState(false);
  const online = useIsOnline();
  const { state, controller } = useMobileVoiceStudy();
  const connecting = state.status === 'connecting';
  const connected = state.status === 'connected';
  const answers = state.quizAnswers ?? [];
  const quizComplete = answers.length === DOCUMENT_VOICE_QUIZ_LENGTH;

  const handleStart = () => {
    onStart();
    setVisible(true);
    void controller.start(documentId);
  };

  const handleClose = () => {
    controller.end();
    setVisible(false);
  };

  const status = connecting
    ? 'Connecting…'
    : connected
      ? state.speaking
        ? 'Voice Study is speaking'
        : state.muted
          ? 'Microphone muted'
          : 'Listening'
      : (state.endNotice ?? 'Conversation ended');

  return (
    <View className="mb-3 gap-2">
      <Button
        label="Talk"
        variant="secondary"
        disabled={!online}
        onPress={handleStart}
      />
      <Text variant="caption" tone="muted">
        {online
          ? 'Your transcript is saved to Notes after the call.'
          : OFFLINE_MESSAGE}
      </Text>
      <Sheet visible={visible} title="Voice Study" onClose={handleClose}>
        <View className="gap-3 pb-2">
          <Text tone="muted">{title}</Text>
          <Text
            accessibilityLiveRegion="polite"
            tone={state.error ? 'destructive' : 'default'}
          >
            {state.error ?? status}
          </Text>
          {connected ? (
            <Text variant="caption" tone="muted">
              Voice sessions last up to{' '}
              {DOCUMENT_VOICE_MAX_DURATION_SECONDS / 60} minutes.
            </Text>
          ) : null}
          {connected && !state.caption && !state.quizAnswers ? (
            <Text>Ask about this document in English, or say “Quiz me.”</Text>
          ) : null}
          {state.partialDocument ? (
            <Text tone="muted">
              Voice Study can cover the beginning of this long document.
            </Text>
          ) : null}
          {state.caption ? (
            <View
              className="gap-1 rounded-xl bg-card p-3"
              accessibilityLiveRegion="polite"
            >
              <Text className="font-sans-medium">
                {state.caption.role === 'user' ? 'You' : 'Voice Study'}
              </Text>
              <Text>{state.caption.transcript}</Text>
            </View>
          ) : null}
          {state.quizAnswers ? (
            <View className="gap-1">
              <Text accessibilityLiveRegion="polite">
                {quizComplete
                  ? 'Quiz complete'
                  : `${answers.length} of ${DOCUMENT_VOICE_QUIZ_LENGTH} quiz questions complete`}
              </Text>
              {connected && !quizComplete ? (
                <Text tone="muted">
                  Answer aloud, or ask for a hint or another try.
                </Text>
              ) : null}
            </View>
          ) : null}
          {answers.length && (quizComplete || state.status === 'ended') ? (
            <View className="gap-3 rounded-xl border border-border p-3">
              <Text accessibilityRole="header" className="font-sans-medium">
                Quiz recap
              </Text>
              {answers.map((answer) => {
                const section = findVoiceSection(
                  headings,
                  ({ block }) => documentBlockText(block),
                  answer.sectionHeading,
                );
                return (
                  <View key={answer.questionNumber} className="gap-1">
                    <Text className="font-sans-medium">{answer.topic}</Text>
                    <Text>
                      {answer.outcome === 'understood'
                        ? 'Understood. '
                        : 'Review. '}
                      {answer.feedback}
                    </Text>
                    {section ? (
                      <Button
                        label={`${connected ? 'End call and review' : 'Review'} ${documentBlockText(section.block)}`}
                        variant="secondary"
                        onPress={() => {
                          handleClose();
                          onReviewSection(section.index);
                        }}
                      />
                    ) : null}
                  </View>
                );
              })}
            </View>
          ) : null}
          {state.status === 'ended' ? (
            <Button
              label="Start another conversation"
              disabled={!online}
              onPress={handleStart}
            />
          ) : (
            <>
              {connected ? (
                <View className="flex-row flex-wrap gap-2">
                  <Button
                    label={
                      state.muted ? 'Unmute microphone' : 'Mute microphone'
                    }
                    variant="secondary"
                    onPress={controller.toggleMute}
                  />
                  <Button
                    label="Quiz me"
                    disabled={!state.quizEnabled || Boolean(state.quizAnswers)}
                    variant="secondary"
                    onPress={controller.startQuiz}
                  />
                </View>
              ) : null}
              <Button
                label={connecting ? 'Cancel' : 'End conversation'}
                variant="destructive"
                onPress={controller.end}
              />
            </>
          )}
        </View>
      </Sheet>
    </View>
  );
}
