import {
  useCallback,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import type {
  AgentPromptContext,
  AgentScope,
  AgentTurn,
  IAgentPromptMenuItem,
} from '@shared-types';
import { isAgentTurnTerminal } from '@shared-types';
import {
  agentThreadApi,
  useCancelAgentTurnMutation,
  useStartAgentTurnMutation,
} from '../../../store/api/AgentThread';
import { useAppDispatch } from '../../../hooks/redux';
import { clearThreadStarting, markThreadStarting } from '../agentThreadStarts';
import { formatLocalIsoDate } from '../../../utils/dateUtils';
import { readAgentRequestErrorMessage } from '../agentPanelErrors';
import type { IAgentPendingTurn } from './useAgentConversation';

function promptContextDirectoryId(
  promptContext: AgentPromptContext | undefined,
): string | undefined {
  if (!promptContext) {
    return undefined;
  }
  if (promptContext.type === 'directory' || promptContext.type === 'document') {
    return promptContext.directoryId;
  }
  return undefined;
}

function samePromptContext(
  first: AgentPromptContext | undefined,
  second: AgentPromptContext | undefined,
): boolean {
  if (!first || !second) return first === second;
  return (
    first.type === second.type &&
    first.label === second.label &&
    first.path === second.path &&
    ('directoryId' in first ? first.directoryId : undefined) ===
      ('directoryId' in second ? second.directoryId : undefined) &&
    ('documentId' in first ? first.documentId : undefined) ===
      ('documentId' in second ? second.documentId : undefined) &&
    ('ruleId' in first ? first.ruleId : undefined) ===
      ('ruleId' in second ? second.ruleId : undefined)
  );
}

interface IAgentRetryRequest {
  threadId: string;
  turnId: string;
  wasNew: boolean;
  promptContext?: AgentPromptContext;
}

interface IAgentSendOptions {
  fromQuestionCard?: boolean;
  agentPrompt?: IAgentPromptMenuItem;
  libraryChangeApprovals?: boolean;
  preserveDraft?: boolean;
  retry?: IAgentRetryRequest;
}

interface IFailedAgentSend {
  message: string;
  options: IAgentSendOptions;
}

export interface IUseAgentPanelHandlers {
  handleSend: (
    rawMessage: string,
    options?: IAgentSendOptions,
  ) => Promise<void>;
  handleStop: () => Promise<void>;
  handleNewChat: () => void;
  handleSelectThread: (threadId: string) => void;
  isStopping: boolean;
  handleRetrySend: () => void;
  hasFailedSend: boolean;
}

export function useAgentPanelHandlers(input: {
  scope: AgentScope;
  directoryId?: string;
  threadId: string | undefined;
  activePromptContext: AgentPromptContext | undefined;
  turn: AgentTurn | null;
  isWorking: boolean;
  selectThread: (threadId: string | undefined) => void;
  rememberThread: (threadId: string | undefined) => void;
  setPendingTurn: Dispatch<SetStateAction<IAgentPendingTurn | null>>;
  setInput: (value: string) => void;
  promoteDraft: (id: string) => void;
  clearRetriedDraft: (
    id: string,
    text: string,
    prompt: IAgentPromptMenuItem | null,
  ) => void;
  restoreSendDraft: (
    id: string,
    wasNew: boolean,
    text: string,
    prompt: IAgentPromptMenuItem | null,
  ) => void;
  /** Clears or restores the saved agent prompt picked in the "/" menu. */
  setAgentPrompt: (value: IAgentPromptMenuItem | null) => void;
  setError: (value: string | null) => void;
}): IUseAgentPanelHandlers {
  const {
    scope,
    directoryId,
    threadId,
    activePromptContext,
    turn,
    isWorking,
    selectThread,
    rememberThread,
    setPendingTurn,
    setInput,
    restoreSendDraft,
    promoteDraft,
    clearRetriedDraft,
    setAgentPrompt,
    setError,
  } = input;
  const dispatch = useAppDispatch();
  const [startAgentTurn] = useStartAgentTurnMutation();
  const [cancelAgentTurn, { isLoading: isStopping }] =
    useCancelAgentTurnMutation();
  // The send the panel still cares about; a thread switch forgets it.
  const latestSendRef = useRef<string | null>(null);
  const [failedSend, setFailedSend] = useState<IFailedAgentSend | null>(null);

  const handleSend = useCallback(
    async (rawMessage: string, options?: IAgentSendOptions) => {
      const keepInput =
        options?.fromQuestionCard === true || options?.preserveDraft === true;
      const agentPrompt = options?.fromQuestionCard
        ? undefined
        : options?.agentPrompt;
      const trimmed = rawMessage.trim();
      if ((!trimmed && !agentPrompt) || isWorking) {
        return;
      }

      const retry =
        options?.retry ??
        (failedSend &&
        trimmed === failedSend.message &&
        agentPrompt?.id === failedSend.options.agentPrompt?.id &&
        agentPrompt?.source === failedSend.options.agentPrompt?.source &&
        options?.libraryChangeApprovals ===
          failedSend.options.libraryChangeApprovals &&
        samePromptContext(
          activePromptContext,
          failedSend.options.retry?.promptContext,
        )
          ? failedSend.options.retry
          : undefined);
      const targetThreadId = retry?.threadId ?? threadId ?? crypto.randomUUID();
      const turnId = retry?.turnId ?? crypto.randomUUID();
      const promptContext = retry ? retry.promptContext : activePromptContext;
      latestSendRef.current = turnId;
      setError(null);
      setFailedSend(null);
      if (!keepInput) {
        setInput('');
        setAgentPrompt(null);
      }
      setPendingTurn({
        threadId: targetThreadId,
        turnId,
        content: trimmed,
        createdAt: new Date().toISOString(),
        promptContext,
        ...(agentPrompt ? { agentPromptName: agentPrompt.name } : {}),
        libraryChangeApprovals: options?.libraryChangeApprovals,
        started: false,
      });
      // Remember the thread first, so closing the panel mid-start still finds it.
      rememberThread(targetThreadId);
      const isNewThread = retry?.wasNew ?? !threadId;
      if (isNewThread) {
        markThreadStarting(targetThreadId);
        promoteDraft(targetThreadId);
        selectThread(targetThreadId);
      }

      let startAccepted = false;
      try {
        await startAgentTurn({
          scope,
          directoryId: promptContextDirectoryId(promptContext) ?? directoryId,
          message: trimmed,
          threadId: targetThreadId,
          turnId,
          promptContext,
          clientLocalDate: formatLocalIsoDate(),
          libraryChangeApprovals: options?.libraryChangeApprovals,
          ...(agentPrompt
            ? {
                agentPrompt: { source: agentPrompt.source, id: agentPrompt.id },
              }
            : {}),
        }).unwrap();
        startAccepted = true;
        if (retry && keepInput) {
          clearRetriedDraft(targetThreadId, trimmed, agentPrompt ?? null);
        }
        setPendingTurn((current) =>
          current?.turnId === turnId ? { ...current, started: true } : current,
        );
        if (isNewThread && latestSendRef.current === turnId) {
          selectThread(targetThreadId);
        }
      } catch (startError) {
        if (!keepInput)
          restoreSendDraft(
            targetThreadId,
            isNewThread,
            trimmed,
            agentPrompt ?? null,
          );
        else if (isNewThread) restoreSendDraft(targetThreadId, true, '', null);
        if (latestSendRef.current !== turnId) {
          return;
        }
        setPendingTurn((current) =>
          current?.turnId === turnId ? null : current,
        );
        if (isNewThread) {
          rememberThread(undefined);
          selectThread(undefined);
        }
        setFailedSend({
          message: trimmed,
          options: {
            agentPrompt,
            libraryChangeApprovals: options?.libraryChangeApprovals,
            retry: {
              threadId: targetThreadId,
              turnId,
              wasNew: isNewThread,
              promptContext,
            },
          },
        });
        setError(
          readAgentRequestErrorMessage(startError, 'Failed to send message'),
        );
      } finally {
        if (isNewThread) {
          if (!startAccepted) clearThreadStarting(targetThreadId);
          dispatch(
            agentThreadApi.util.invalidateTags([
              { type: 'AgentThread', id: targetThreadId },
            ]),
          );
        }
      }
    },
    [
      activePromptContext,
      directoryId,
      dispatch,
      isWorking,
      rememberThread,
      restoreSendDraft,
      promoteDraft,
      clearRetriedDraft,
      failedSend,
      scope,
      selectThread,
      setError,
      setAgentPrompt,
      setInput,
      setPendingTurn,
      startAgentTurn,
      threadId,
    ],
  );

  const handleStop = useCallback(async () => {
    if (!threadId || !turn || isAgentTurnTerminal(turn.status)) {
      return;
    }
    try {
      await cancelAgentTurn({ threadId, turnId: turn.id }).unwrap();
    } catch (stopError) {
      setError(
        readAgentRequestErrorMessage(stopError, 'Failed to stop the agent'),
      );
    }
  }, [cancelAgentTurn, setError, threadId, turn]);

  // Switching threads never stops a running turn; it keeps going server-side.
  const handleNewChat = useCallback(() => {
    latestSendRef.current = null;
    setPendingTurn(null);
    setError(null);
    setFailedSend(null);
    selectThread(undefined);
  }, [selectThread, setError, setPendingTurn]);

  const handleSelectThread = useCallback(
    (nextThreadId: string) => {
      if (nextThreadId === threadId) {
        return;
      }
      latestSendRef.current = null;
      setPendingTurn(null);
      setError(null);
      setFailedSend(null);
      selectThread(nextThreadId);
    },
    [selectThread, setError, setPendingTurn, threadId],
  );

  return {
    handleSend,
    handleStop,
    handleNewChat,
    handleSelectThread,
    isStopping,
    hasFailedSend: failedSend !== null,
    handleRetrySend: () => {
      if (failedSend)
        void handleSend(failedSend.message, {
          ...failedSend.options,
          preserveDraft: true,
        });
    },
  };
}
