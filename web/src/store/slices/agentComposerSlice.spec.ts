import { describe, expect, it } from 'vitest';
import reducer, {
  moveAgentDraft,
  insertAgentDraftSuggestion,
  restoreAgentDraft,
  updateAgentDraft,
} from './agentComposerSlice';

const prompt = {
  id: 'organize',
  source: 'blueprint' as const,
  name: 'Organize library',
};

describe('workspace agent drafts', () => {
  it('inserts each suggested request once and preserves existing text and prompt', () => {
    const suggestion = insertAgentDraftSuggestion({
      key: 'chat',
      sentence: 'Please revise the proposal.',
    });
    let state = reducer(
      undefined,
      updateAgentDraft({
        key: 'chat',
        changes: { text: 'My details', prompt },
      }),
    );
    state = reducer(state, suggestion);
    state = reducer(state, suggestion);
    expect(state.drafts.chat).toEqual({
      text: 'Please revise the proposal.\n\nMy details',
      prompt,
    });
  });

  it('does not insert a suggestion that would exceed the message limit', () => {
    const text = 'x'.repeat(9990);
    let state = reducer(
      undefined,
      updateAgentDraft({ key: 'chat', changes: { text, prompt } }),
    );
    state = reducer(
      state,
      insertAgentDraftSuggestion({
        key: 'chat',
        sentence: 'Please revise the proposal.',
      }),
    );
    expect(state.drafts.chat).toEqual({ text, prompt });
  });

  it('keeps text and prompt selection separate for each account and conversation', () => {
    let state = reducer(
      undefined,
      updateAgentDraft({
        key: 'user1/chat1',
        changes: { text: 'First draft', prompt },
      }),
    );
    state = reducer(
      state,
      updateAgentDraft({
        key: 'user1/chat2',
        changes: { text: 'Second draft' },
      }),
    );
    state = reducer(
      state,
      updateAgentDraft({
        key: 'user2/chat1',
        changes: { text: 'Other account' },
      }),
    );
    expect(state.drafts['user1/chat1']).toEqual({
      text: 'First draft',
      prompt,
    });
    expect(state.drafts['user1/chat2']).toEqual({
      text: 'Second draft',
      prompt: null,
    });
    expect(state.drafts['user2/chat1'].text).toBe('Other account');
  });

  it('preserves a newly typed follow-up when an earlier send fails', () => {
    let state = reducer(
      undefined,
      updateAgentDraft({
        key: 'new',
        changes: { text: 'Follow-up question', prompt },
      }),
    );
    state = reducer(
      state,
      restoreAgentDraft({
        key: 'new',
        draft: { text: 'Failed request', prompt: null },
      }),
    );
    expect(state.drafts.new).toEqual({ text: 'Follow-up question', prompt });
  });

  it('restores a failed request when the composer is empty', () => {
    const state = reducer(
      undefined,
      restoreAgentDraft({
        key: 'new',
        draft: { text: 'Try organizing', prompt },
      }),
    );
    expect(state.drafts.new).toEqual({ text: 'Try organizing', prompt });
  });

  it('moves a retained draft to a newly created thread without overwriting another draft', () => {
    let state = reducer(
      undefined,
      updateAgentDraft({
        key: 'new',
        changes: { text: 'Next message', prompt },
      }),
    );
    state = reducer(state, moveAgentDraft({ from: 'new', to: 'thread1' }));
    expect(state.drafts.thread1).toEqual({ text: 'Next message', prompt });
    expect(state.drafts.new).toBeUndefined();
    state = reducer(
      state,
      updateAgentDraft({ key: 'new', changes: { text: 'Unrelated new chat' } }),
    );
    state = reducer(state, moveAgentDraft({ from: 'new', to: 'thread1' }));
    expect(state.drafts.thread1.text).toBe('Next message');
    expect(state.drafts.new.text).toBe('Unrelated new chat');
  });
});
