import { useCallback, useEffect, useRef } from 'react';
import type { AgentScope, IAgentPromptMenuItem } from '@shared-types';
import { useAppDispatch, useAppSelector } from '../../../hooks/redux';
import {
  EMPTY_AGENT_DRAFT,
  appendAgentDraftPrefill,
  insertAgentDraftSuggestion,
  clearMatchingAgentDraft,
  moveAgentDraft,
  restoreAgentDraft,
  updateAgentDraft,
} from '../../../store/slices/agentComposerSlice';
import { agentPanelContextKey } from '../agentThreadStorage';

interface IAgentComposerDraftInput {
  userId?: string;
  scope: AgentScope;
  directoryId?: string;
  threadId?: string;
  initialInput?: string;
}

export function useAgentComposerDraft(input: IAgentComposerDraftInput) {
  const { userId, scope, directoryId, threadId, initialInput } = input;
  const dispatch = useAppDispatch();
  const keyForThread = useCallback(
    (id?: string) =>
      JSON.stringify([
        userId,
        agentPanelContextKey(scope, directoryId),
        id ?? 'new',
      ]),
    [directoryId, scope, userId],
  );
  const key = keyForThread(threadId);
  const draft = useAppSelector(
    (state) => state.agentComposer.drafts[key] ?? EMPTY_AGENT_DRAFT,
  );
  const initialInputApplied = useRef(false);

  useEffect(() => {
    if (!initialInputApplied.current && userId && initialInput !== undefined) {
      initialInputApplied.current = true;
      dispatch(appendAgentDraftPrefill({ key, text: initialInput }));
    }
  }, [dispatch, initialInput, key, userId]);

  const setInput = useCallback(
    (text: string) => {
      dispatch(updateAgentDraft({ key, changes: { text } }));
    },
    [dispatch, key],
  );

  const setPicked = useCallback(
    (prompt: IAgentPromptMenuItem | null) => {
      dispatch(updateAgentDraft({ key, changes: { prompt } }));
    },
    [dispatch, key],
  );

  const insertSuggestedRequest = useCallback(
    (sentence: string) => {
      dispatch(insertAgentDraftSuggestion({ key, sentence }));
    },
    [dispatch, key],
  );

  const clearRetriedDraft = useCallback(
    (id: string, text: string, prompt: IAgentPromptMenuItem | null) => {
      dispatch(
        clearMatchingAgentDraft({
          key: keyForThread(id),
          draft: { text, prompt },
        }),
      );
    },
    [dispatch, keyForThread],
  );

  const restoreSendDraft = useCallback(
    (
      id: string,
      wasNew: boolean,
      text: string,
      prompt: IAgentPromptMenuItem | null,
    ) => {
      const source = keyForThread(id);
      const destination = wasNew ? keyForThread() : source;
      if (wasNew) dispatch(moveAgentDraft({ from: source, to: destination }));
      dispatch(
        restoreAgentDraft({ key: destination, draft: { text, prompt } }),
      );
    },
    [dispatch, keyForThread],
  );

  const resetNewDraft = useCallback(() => {
    dispatch(
      updateAgentDraft({
        key: keyForThread(),
        changes: { text: '', prompt: null },
      }),
    );
  }, [dispatch, keyForThread]);
  const promoteDraft = useCallback(
    (id: string) => {
      dispatch(moveAgentDraft({ from: keyForThread(), to: keyForThread(id) }));
    },
    [dispatch, keyForThread],
  );
  return {
    input: draft.text,
    picked: draft.prompt,
    setInput,
    setPicked,
    restoreSendDraft,
    resetNewDraft,
    promoteDraft,
    insertSuggestedRequest,
    clearRetriedDraft,
  };
}
