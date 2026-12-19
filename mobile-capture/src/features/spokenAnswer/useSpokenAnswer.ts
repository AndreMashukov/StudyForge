import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useQuery } from '@tanstack/react-query';
import {
  createSpokenAnswerController,
  type ISpokenAnswerClip,
} from '@studyforge/client-data/scratch-pad/spokenAnswerController';
import { isFeatureInPlan } from '../../lib/api/studyforgeApi';
import {
  createMobileAnswerRecorder,
  describeMobileRecorderError,
} from './mobileAnswerRecorder';
import { describeTranscribeError } from './spokenAnswerErrors';

interface IUseSpokenAnswer {
  question: string;
  transcribe: (clip: ISpokenAnswerClip) => Promise<string>;
  onText: (text: string) => void;
  /** Called before recording, to silence anything the app is playing. */
  onStart: () => void;
}

export function useSpokenAnswer(props: IUseSpokenAnswer) {
  const focused = useIsFocused();
  const latest = useRef(props);
  latest.current = props;
  const permissionPrompt = useRef(false);
  const [controller] = useState(() =>
    createSpokenAnswerController({
      createRecorder: () => {
        latest.current.onStart();
        return createMobileAnswerRecorder((active) => {
          permissionPrompt.current = active;
        });
      },
      transcribe: (clip) => latest.current.transcribe(clip),
      onText: (text) => latest.current.onText(text),
      describeRecorderError: describeMobileRecorderError,
      describeTranscribeError,
    }),
  );
  const state = useSyncExternalStore(controller.subscribe, controller.getState);

  // A recording belongs to the question it answered, and to this card.
  useEffect(() => controller.reset, [controller, props.question]);

  // Leaving the reader or the app ends the recording but keeps what was said.
  useEffect(() => {
    if (!focused) controller.stop();
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'background' && !permissionPrompt.current) controller.stop();
    });
    return () => subscription.remove();
  }, [controller, focused]);

  return { state, controller };
}

export type SpokenAnswerAccess = 'loading' | 'included' | 'locked';

/** Whether the learner's plan includes speaking answers. */
export function useSpokenAnswerAccess(
  userId: string | undefined,
  enabled: boolean,
): SpokenAnswerAccess {
  const query = useQuery({
    queryKey: ['spokenAnswerAccess', userId ?? ''],
    enabled: Boolean(userId) && enabled,
    staleTime: 5 * 60_000,
    queryFn: () => isFeatureInPlan('scratchPadTranscription'),
  });
  // If the plan could not be read, offer the microphone: the server decides.
  if (query.data === undefined) return query.isError ? 'included' : 'loading';
  return query.data ? 'included' : 'locked';
}
