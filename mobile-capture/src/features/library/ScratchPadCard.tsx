import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { MaterialIcons } from '@expo/vector-icons';
import {
  SCRATCH_PAD_ANSWER_MAX_LENGTH,
  type EvaluateScratchPadAnswerResponse,
  type IScratchPadAttempt,
} from '@shared-types';
import { appendSpokenText } from '@studyforge/client-data/scratch-pad/spokenAnswerController';
import {
  Button,
  Text,
  TextInputField,
  mobileUiColors,
} from '@studyforge/mobile-ui';
import {
  evaluateScratchPadAnswer,
  getCallableErrorMessage,
  saveScratchPadAnswer,
  transcribeScratchPadAnswer,
} from '../../lib/api/studyforgeApi';
import { useIsOnline } from '../../lib/network/online';
import { SpokenAnswerControls } from '../spokenAnswer/SpokenAnswerControls';
import {
  useSpokenAnswer,
  useSpokenAnswerAccess,
} from '../spokenAnswer/useSpokenAnswer';
import type { IMobileScratchPad } from './libraryData';

/**
 * Reveal mode (free) and Answer mode (typed or spoken, then an LLM score 1 to 10
 * plus a hint), decision 15.
 */
export function ScratchPadCard({
  documentId,
  pad,
  userId,
  onRecordingStart,
}: {
  documentId: string;
  pad: IMobileScratchPad;
  userId: string | undefined;
  onRecordingStart: () => void;
}) {
  const online = useIsOnline();
  const router = useRouter();
  const [mode, setMode] = useState<'idle' | 'revealed' | 'answering'>('idle');
  const [answer, setAnswer] = useState('');
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<EvaluateScratchPadAnswerResponse | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  // Graded answers that did not reach Notes. Kept when the question changes.
  const [unsaved, setUnsaved] = useState<IScratchPadAttempt[]>([]);
  const [saving, setSaving] = useState(false);
  const shownQuestion = useRef(pad.question);

  // The question can be replaced on another device while this card is open.
  useEffect(() => {
    if (shownQuestion.current === pad.question) return;
    shownQuestion.current = pad.question;
    setMode('idle');
    setAnswer('');
    setResult(null);
    setError(null);
  }, [pad.question]);

  const spoken = useSpokenAnswer({
    question: pad.question,
    transcribe: (clip) =>
      transcribeScratchPadAnswer({
        documentId,
        sectionIndex: pad.sectionIndex,
        question: pad.question,
        ...clip,
      }),
    onText: (text) => setAnswer((current) => appendSpokenText(current, text)),
    onStart: onRecordingStart,
  });
  const spokenAccess = useSpokenAnswerAccess(
    userId,
    online && mode === 'answering',
  );
  const speaking = spoken.state.status !== 'idle';
  const answerTooLong = answer.trim().length > SCRATCH_PAD_ANSWER_MAX_LENGTH;

  const check = async () => {
    const { question } = pad;
    setChecking(true);
    setError(null);
    try {
      const evaluation = await evaluateScratchPadAnswer({
        documentId,
        sectionIndex: pad.sectionIndex,
        question,
        userAnswer: answer.trim(),
      });
      const { note } = evaluation;
      if (note?.status === 'failed') {
        setUnsaved((current) => [...current, note.attempt]);
      }
      if (shownQuestion.current === question) setResult(evaluation);
    } catch (checkError) {
      if (shownQuestion.current === question) {
        setError(getCallableErrorMessage(checkError));
      }
    } finally {
      setChecking(false);
    }
  };

  const retrySave = async () => {
    setSaving(true);
    setError(null);
    try {
      for (const attempt of unsaved) {
        const { noteId } = await saveScratchPadAnswer({
          documentId,
          sectionIndex: pad.sectionIndex,
          attempt,
        });
        setUnsaved((current) => current.filter(({ id }) => id !== attempt.id));
        setResult((current) =>
          current?.note?.status === 'failed' &&
          current.note.attempt.id === attempt.id
            ? { ...current, note: { status: 'saved', noteId } }
            : current,
        );
      }
    } catch (saveError) {
      setError(getCallableErrorMessage(saveError));
    } finally {
      setSaving(false);
    }
  };
  const savedNoteId =
    result?.note?.status === 'saved' ? result.note.noteId : undefined;

  return (
    <View className="my-3 gap-2 rounded-3xl bg-card p-4">
      <View className="flex-row items-center gap-1.5">
        <MaterialIcons
          name="auto-awesome"
          size={14}
          color={mobileUiColors.mutedForeground}
        />
        <Text variant="caption" tone="muted" className="font-sans-semibold">
          Scratch pad · recall
        </Text>
      </View>
      <Text className="font-sans-medium">{pad.question}</Text>

      {mode === 'idle' ? (
        <View className="flex-row gap-2">
          <Button
            label="Reveal answer"
            size="sm"
            variant="secondary"
            onPress={() => setMode('revealed')}
            className="bg-background"
          />
          <Button
            label="Answer"
            size="sm"
            variant="secondary"
            onPress={() => setMode('answering')}
            className="bg-background"
          />
        </View>
      ) : null}

      {mode === 'answering' && !result ? (
        <>
          <TextInputField
            value={answer}
            onChangeText={setAnswer}
            placeholder={
              spokenAccess === 'locked'
                ? 'Type your answer'
                : 'Type or speak your answer'
            }
            multiline
            numberOfLines={3}
            maxLength={SCRATCH_PAD_ANSWER_MAX_LENGTH}
            className="bg-background"
          />
          <View className="flex-row gap-2">
            <Button
              label={checking ? 'Checking…' : 'Check'}
              size="sm"
              disabled={
                checking ||
                speaking ||
                answerTooLong ||
                !online ||
                !answer.trim()
              }
              onPress={() => void check()}
            />
            <Button
              label="Reveal instead"
              size="sm"
              variant="ghost"
              onPress={() => {
                // There is no way back to the answer box, so drop the recording.
                spoken.controller.reset();
                setMode('revealed');
              }}
            />
          </View>
          <SpokenAnswerControls
            access={spokenAccess}
            state={spoken.state}
            controller={spoken.controller}
            online={online}
            disabled={checking}
          />
          {answerTooLong ? (
            <Text variant="caption" tone="destructive">
              {`Your answer is over ${SCRATCH_PAD_ANSWER_MAX_LENGTH.toLocaleString()} characters. Shorten it to check it.`}
            </Text>
          ) : null}
          {!online ? (
            <Text variant="caption" tone="muted">
              Speaking and checking need a connection. You can still reveal the
              answer.
            </Text>
          ) : null}
        </>
      ) : null}

      {result ? (
        <View className="gap-1 border-t border-border pt-2">
          <Text className="font-sans-semibold">{result.score} / 10</Text>
          {result.hint ? <Text tone="muted">{result.hint}</Text> : null}
          {savedNoteId ? (
            <Button
              label="Saved to Notes"
              size="sm"
              variant="ghost"
              onPress={() =>
                router.push({
                  pathname: '/note/[id]',
                  params: { id: savedNoteId },
                })
              }
            />
          ) : null}
          <Button
            label="Show the answer"
            size="sm"
            variant="ghost"
            onPress={() => setMode('revealed')}
          />
        </View>
      ) : null}

      {mode === 'revealed' ? (
        <Text tone="muted" className="border-t border-border pt-2">
          {pad.answer}
        </Text>
      ) : null}
      {unsaved.length ? (
        <View className="gap-1">
          <Text variant="caption" tone="destructive">
            {unsaved.length === 1
              ? 'Your answer was graded but not saved to Notes.'
              : `${unsaved.length} graded answers were not saved to Notes.`}
          </Text>
          <Button
            label={saving ? 'Saving…' : 'Save again'}
            size="sm"
            variant="secondary"
            disabled={saving || !online}
            onPress={() => void retrySave()}
            className="bg-background"
          />
        </View>
      ) : null}
      {error ? (
        <Text variant="caption" tone="destructive">
          {error}
        </Text>
      ) : null}
    </View>
  );
}
