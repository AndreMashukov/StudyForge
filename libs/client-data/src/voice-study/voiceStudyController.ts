import type {
  DocumentVoiceQuizAnswer,
  IStartDocumentVoiceSessionResponse,
} from '@shared-types';
import { describeVoiceCallEnd, readVoiceCallEnd } from './voiceCallEnd';
import { readFinalCaption, type IVoiceCaption } from './voiceCaptions';
import { readVoiceQuizEvents } from './voiceQuizEvents';

type VoiceEvent =
  | { type: 'audio-ready' | 'ended' | 'connection-lost' }
  | { type: 'speaking'; speaking: boolean }
  | { type: 'message'; message: unknown };

export interface IVoiceTransport {
  prepare(): Promise<void>;
  join(session: IStartDocumentVoiceSessionResponse): Promise<void>;
  setMuted(muted: boolean): void;
  send(message: {
    type: 'add-message';
    message: { role: 'user'; content: string };
    triggerResponseEnabled: true;
  }): void;
  close(): void;
}

interface IVoiceStudyDependencies {
  createTransport: (emit: (event: VoiceEvent) => void) => IVoiceTransport;
  startSession: (
    documentId: string,
  ) => Promise<IStartDocumentVoiceSessionResponse>;
  describeSetupError: (error: unknown) => string;
}

interface IVoiceStudyState {
  status: 'idle' | 'connecting' | 'connected' | 'ended';
  speaking: boolean;
  muted: boolean;
  caption: IVoiceCaption | null;
  partialDocument: boolean;
  quizEnabled: boolean;
  quizAnswers: DocumentVoiceQuizAnswer[] | null;
  error: string | null;
  endNotice: string | null;
}

interface IVoiceCall {
  transport: IVoiceTransport;
  joined: boolean;
  endedDuringJoin: boolean;
  audioReady: boolean;
  quizAllowed: boolean;
  offlineTimer?: ReturnType<typeof setTimeout>;
}

const initialState: IVoiceStudyState = {
  status: 'idle',
  speaking: false,
  muted: false,
  caption: null,
  partialDocument: false,
  quizEnabled: false,
  quizAnswers: null,
  error: null,
  endNotice: null,
};

export function createVoiceStudyController(deps: IVoiceStudyDependencies) {
  let state = initialState;
  let active: IVoiceCall | undefined;
  let online = true;
  const listeners = new Set<() => void>();

  const update = (patch: Partial<IVoiceStudyState>) => {
    state = { ...state, ...patch };
    for (const notify of listeners) notify();
  };

  const clearOfflineTimer = (call: IVoiceCall) => {
    clearTimeout(call.offlineTimer);
    call.offlineTimer = undefined;
  };

  const end = (
    feedback: Pick<IVoiceStudyState, 'error' | 'endNotice'> = {
      error: null,
      endNotice: null,
    },
  ) => {
    const call = active;
    if (!call) return;
    active = undefined;
    clearOfflineTimer(call);
    call.transport.close();
    update({
      status: 'ended',
      speaking: false,
      muted: false,
      quizEnabled: false,
      ...feedback,
    });
  };

  const connectionLost = () =>
    end({
      error: 'The voice connection was interrupted. Try again.',
      endNotice: null,
    });

  const setOnline = (next: boolean) => {
    online = next;
    const call = active;
    if (!call) return;
    if (online) clearOfflineTimer(call);
    else if (call.joined && call.offlineTimer === undefined) {
      call.offlineTimer = setTimeout(connectionLost, 5000);
    }
  };

  const readMessage = (call: IVoiceCall, message: unknown) => {
    const ending = readVoiceCallEnd(message);
    if (ending) {
      // SDK cleanup during a rejected join can emit a synthetic end event.
      if (
        !call.joined &&
        (!ending.reason || ending.reason === 'customer-ended-call')
      )
        return;
      const { notice, error } = describeVoiceCallEnd(ending.reason);
      end({ endNotice: notice ?? null, error: error ?? null });
      return;
    }

    const caption = readFinalCaption(message);
    if (caption) update({ caption });
    for (const { answers } of readVoiceQuizEvents(message)) {
      const merged = new Map(
        (state.quizAnswers ?? []).map((answer) => [
          answer.questionNumber,
          answer,
        ]),
      );
      for (const answer of answers) {
        if (!merged.has(answer.questionNumber))
          merged.set(answer.questionNumber, answer);
      }
      update({
        quizAnswers: [...merged.values()].sort(
          (left, right) => left.questionNumber - right.questionNumber,
        ),
      });
    }
  };

  const start = async (documentId: string) => {
    if (active) return;
    if (!online) {
      update({
        ...initialState,
        status: 'ended',
        error: 'Reconnect to start Voice Study.',
      });
      return;
    }

    const receive = (event: VoiceEvent) => {
      if (active !== call) return;
      switch (event.type) {
        case 'audio-ready':
          call.audioReady = true;
          update({ quizEnabled: call.quizAllowed });
          break;
        case 'speaking':
          update({ speaking: event.speaking });
          break;
        case 'ended':
          if (call.joined) end();
          else call.endedDuringJoin = true;
          break;
        case 'connection-lost':
          if (call.joined) connectionLost();
          else call.endedDuringJoin = true;
          break;
        case 'message':
          readMessage(call, event.message);
          break;
      }
    };
    const call: IVoiceCall = {
      transport: deps.createTransport(receive),
      joined: false,
      endedDuringJoin: false,
      audioReady: false,
      quizAllowed: false,
    };
    active = call;
    update({ ...initialState, status: 'connecting' });

    try {
      await call.transport.prepare();
      if (active !== call) return;
      const session = await deps.startSession(documentId);
      if (active !== call) return;
      call.quizAllowed = session.quizEnabled === true;
      update({ partialDocument: session.partialDocument });
      await call.transport.join(session);
      if (active !== call) return;
      if (call.endedDuringJoin)
        throw new Error('Voice room closed during setup');
      call.joined = true;
      update({
        status: 'connected',
        quizEnabled: call.quizAllowed && call.audioReady,
      });
      setOnline(online);
    } catch (error) {
      if (active === call)
        end({ error: deps.describeSetupError(error), endNotice: null });
    }
  };

  return {
    start,
    end: () => end(),
    setOnline,
    getState: () => state,
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
    toggleMute() {
      if (!active?.joined) return;
      const muted = !state.muted;
      try {
        active.transport.setMuted(muted);
        if (active?.joined) update({ muted });
      } catch {
        connectionLost();
      }
    },
    startQuiz() {
      if (!active?.joined || !state.quizEnabled || state.quizAnswers) return;
      try {
        active.transport.send({
          type: 'add-message',
          message: { role: 'user', content: 'Quiz me.' },
          triggerResponseEnabled: true,
        });
        if (active?.joined && !state.quizAnswers) update({ quizAnswers: [] });
      } catch {
        connectionLost();
      }
    },
  };
}

export type VoiceStudyController = ReturnType<
  typeof createVoiceStudyController
>;
export type VoiceEventListener = (event: VoiceEvent) => void;
