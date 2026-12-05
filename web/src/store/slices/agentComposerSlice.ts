import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { IAgentPromptMenuItem } from '@shared-types';

export interface IAgentComposerDraft {
  text: string;
  prompt: IAgentPromptMenuItem | null;
}

interface IAgentComposerState {
  drafts: Record<string, IAgentComposerDraft>;
}

export const EMPTY_AGENT_DRAFT: IAgentComposerDraft = {
  text: '',
  prompt: null,
};
const initialState: IAgentComposerState = { drafts: {} };

const agentComposerSlice = createSlice({
  name: 'agentComposer',
  initialState,
  reducers: {
    appendAgentDraftPrefill: (
      state,
      action: PayloadAction<{ key: string; text: string }>,
    ) => {
      const current = state.drafts[action.payload.key] ?? EMPTY_AGENT_DRAFT;
      state.drafts[action.payload.key] = {
        ...current,
        text: [current.text, action.payload.text].filter(Boolean).join('\n\n'),
      };
    },
    insertAgentDraftSuggestion: (
      state,
      action: PayloadAction<{ key: string; sentence: string }>,
    ) => {
      const { key, sentence } = action.payload;
      const current = state.drafts[key] ?? EMPTY_AGENT_DRAFT;
      if (current.text.startsWith(sentence)) return;
      const text = [sentence, current.text].filter(Boolean).join('\n\n');
      if (text.length <= 10_000) state.drafts[key] = { ...current, text };
    },
    clearMatchingAgentDraft: (
      state,
      action: PayloadAction<{ key: string; draft: IAgentComposerDraft }>,
    ) => {
      const { key, draft } = action.payload;
      const current = state.drafts[key];
      if (
        current?.text === draft.text &&
        current.prompt?.id === draft.prompt?.id &&
        current.prompt?.source === draft.prompt?.source
      ) {
        state.drafts[key] = EMPTY_AGENT_DRAFT;
      }
    },
    updateAgentDraft: (
      state,
      action: PayloadAction<{
        key: string;
        changes: Partial<IAgentComposerDraft>;
      }>,
    ) => {
      state.drafts[action.payload.key] = {
        ...(state.drafts[action.payload.key] ?? EMPTY_AGENT_DRAFT),
        ...action.payload.changes,
      };
    },
    restoreAgentDraft: (
      state,
      action: PayloadAction<{ key: string; draft: IAgentComposerDraft }>,
    ) => {
      const current = state.drafts[action.payload.key];
      // A failed send must not overwrite the next message already being drafted.
      if (!current?.text && !current?.prompt) {
        state.drafts[action.payload.key] = action.payload.draft;
      }
    },
    moveAgentDraft: (
      state,
      action: PayloadAction<{ from: string; to: string }>,
    ) => {
      const source = state.drafts[action.payload.from];
      const target = state.drafts[action.payload.to];
      if (source && !target?.text && !target?.prompt) {
        state.drafts[action.payload.to] = source;
        delete state.drafts[action.payload.from];
      }
    },
  },
});

export const {
  appendAgentDraftPrefill,
  insertAgentDraftSuggestion,
  clearMatchingAgentDraft,
  updateAgentDraft,
  restoreAgentDraft,
  moveAgentDraft,
} = agentComposerSlice.actions;
export default agentComposerSlice.reducer;
