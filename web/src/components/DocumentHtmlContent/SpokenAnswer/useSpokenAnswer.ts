import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  createSpokenAnswerController,
  type ISpokenAnswerClip,
  type ISpokenAnswerFailure,
} from '@studyforge/client-data/scratch-pad/spokenAnswerController';
import {
  isScratchPadQuestionChangedError,
  readScratchPadRefusal,
} from '../scratchPadErrors';
import {
  createBrowserAnswerRecorder,
  describeBrowserRecorderError,
} from './browserAnswerRecorder';

function describeTranscribeError(error: unknown): ISpokenAnswerFailure {
  if (isScratchPadQuestionChangedError(error)) {
    return {
      message:
        'This question was replaced while you were answering. Reload the document to see the new one.',
      canRetry: false,
    };
  }
  const refusal = readScratchPadRefusal(error);
  return {
    message:
      refusal?.message ??
      'Couldn’t write down your answer. Your recording is still here.',
    canRetry: refusal?.canRetry ?? true,
  };
}

interface IUseSpokenAnswer {
  question: string;
  transcribe: (clip: ISpokenAnswerClip) => Promise<string>;
  onText: (text: string) => void;
}

export function useSpokenAnswer(props: IUseSpokenAnswer) {
  const latest = useRef(props);
  latest.current = props;
  const [controller] = useState(() =>
    createSpokenAnswerController({
      createRecorder: createBrowserAnswerRecorder,
      transcribe: (clip) => latest.current.transcribe(clip),
      onText: (text) => latest.current.onText(text),
      describeRecorderError: describeBrowserRecorderError,
      describeTranscribeError,
    }),
  );
  const state = useSyncExternalStore(controller.subscribe, controller.getState);

  // A recording belongs to the question it answered, and to this card.
  useEffect(() => controller.reset, [controller, props.question]);

  return { state, controller };
}
