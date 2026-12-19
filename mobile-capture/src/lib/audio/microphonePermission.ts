import {
  getRecordingPermissionsAsync,
  requestRecordingPermissionsAsync,
} from 'expo-audio';
import { AppState } from 'react-native';

/** Its message is written for the learner. */
export class MicrophonePermissionError extends Error {}

function waitForForeground(): Promise<boolean> {
  if (AppState.currentState === 'active') return Promise.resolve(true);
  return new Promise((resolve) => {
    const finish = (active: boolean) => {
      clearTimeout(timeout);
      subscription.remove();
      resolve(active);
    };
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') finish(true);
    });
    const timeout = setTimeout(() => finish(false), 3000);
  });
}

interface IEnsureMicrophonePermission {
  /** True once the caller no longer needs the microphone. */
  isClosed: () => boolean;
  /** Android can briefly background the app while its prompt is open. */
  onPrompt?: (active: boolean) => void;
}

/** Asks for the microphone if needed. Throws when it cannot be used. */
export async function ensureMicrophonePermission({
  isClosed,
  onPrompt,
}: IEnsureMicrophonePermission): Promise<void> {
  let permission = await getRecordingPermissionsAsync();
  if (!permission.granted && permission.canAskAgain && !isClosed()) {
    onPrompt?.(true);
    try {
      permission = await requestRecordingPermissionsAsync();
      if (permission.granted && !isClosed() && !(await waitForForeground())) {
        throw new MicrophonePermissionError(
          'Bring StudyForge to the foreground, then try again.',
        );
      }
    } finally {
      onPrompt?.(false);
    }
  }
  if (!permission.granted) {
    throw new MicrophonePermissionError(
      'Allow microphone access in your device settings, then try again.',
    );
  }
}
