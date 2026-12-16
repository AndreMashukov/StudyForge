import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { createVoiceStudyController } from '@studyforge/client-data/voice-study/voiceStudyController';
import { useStartDocumentVoiceMutation } from '../../../../store/api/DocumentVoice/DocumentVoiceApi';
import {
  createWebVoiceTransport,
  describeWebVoiceSetupError,
} from './webVoiceTransport';

export function useDocumentVoiceStudy(documentId: string) {
  const [startSession] = useStartDocumentVoiceMutation({
    selectFromResult: () => ({}),
  });

  const controller = useMemo(
    () =>
      createVoiceStudyController({
        createTransport: createWebVoiceTransport,
        startSession: (id) => {
          const request = startSession({ documentId: id });
          return request.unwrap().finally(request.reset);
        },
        describeSetupError: describeWebVoiceSetupError,
      }),
    [startSession],
  );
  const state = useSyncExternalStore(controller.subscribe, controller.getState);

  useEffect(() => {
    const handleOffline = () => controller.setOnline(false);
    const handleOnline = () => controller.setOnline(true);
    window.addEventListener('pagehide', controller.end);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('pagehide', controller.end);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
      controller.end();
    };
  }, [controller]);

  return {
    ...state,
    handleStart: () => controller.start(documentId),
    handleEnd: controller.end,
    handleStartQuiz: controller.startQuiz,
    handleToggleMute: controller.toggleMute,
  };
}
