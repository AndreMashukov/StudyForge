import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { createVoiceStudyController } from '@studyforge/client-data/voice-study/voiceStudyController';
import { startDocumentVoice } from '../../lib/api/studyforgeApi';
import { useIsOnline } from '../../lib/network/online';
import {
  createMobileVoiceTransport,
  describeMobileVoiceSetupError,
} from './mobileVoiceTransport';

export function useMobileVoiceStudy() {
  const online = useIsOnline();
  const focused = useIsFocused();
  const permissionPrompt = useRef(false);
  const [controller] = useState(() =>
    createVoiceStudyController({
      createTransport: (emit) =>
        createMobileVoiceTransport(emit, (active) => {
          permissionPrompt.current = active;
        }),
      startSession: (documentId) => startDocumentVoice({ documentId }),
      describeSetupError: describeMobileVoiceSetupError,
    }),
  );
  const state = useSyncExternalStore(controller.subscribe, controller.getState);

  useEffect(() => {
    controller.setOnline(online);
  }, [controller, online]);

  useEffect(() => {
    if (!focused) controller.end();
    const subscription = AppState.addEventListener('change', (next) => {
      // Android can briefly background the app while showing its permission prompt.
      if (next === 'background' && !permissionPrompt.current) controller.end();
    });
    return () => {
      subscription.remove();
      controller.end();
    };
  }, [controller, focused]);

  return { state, controller };
}
