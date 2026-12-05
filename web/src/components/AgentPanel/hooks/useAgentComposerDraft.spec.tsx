/** @vitest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { describe, expect, it } from 'vitest';
import reducer from '../../../store/slices/agentComposerSlice';
import { useAgentComposerDraft } from './useAgentComposerDraft';
import { useAgentPanelThread } from './useAgentPanelThread';
import { writeActiveThreadId } from '../agentThreadStorage';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe('reopening a workspace-agent composer', () => {
  it('appends prefilled text once without overwriting a saved draft or prompt', () => {
    const store = configureStore({ reducer: { agentComposer: reducer } });
    const container = document.createElement('div');
    const root = createRoot(container);
    let draft: ReturnType<typeof useAgentComposerDraft> | undefined;
    function Harness({ prefill }: { prefill?: string }) {
      draft = useAgentComposerDraft({
        userId: 'user',
        scope: 'workspace',
        threadId: 'chat',
        initialInput: prefill,
      });
      return null;
    }
    const render = (prefill?: string) =>
      root.render(
        <Provider store={store}>
          <Harness prefill={prefill} />
        </Provider>,
      );
    try {
      act(() => render());
      act(() => {
        draft?.setInput('My unsent question');
        draft?.setPicked({ id: 'prompt', source: 'rule', name: 'My prompt' });
      });
      act(() => root.render(null));
      act(() => render('Explain the search results'));
      expect(draft?.input).toBe(
        'My unsent question\n\nExplain the search results',
      );
      expect(draft?.picked?.id).toBe('prompt');
      act(() => render('Another prefill'));
      expect(draft?.input).toBe(
        'My unsent question\n\nExplain the search results',
      );
    } finally {
      act(() => root.unmount());
    }
  });

  it('restores the remembered conversation draft and prompt after the panel unmounts', () => {
    const store = configureStore({ reducer: { agentComposer: reducer } });
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    let draft: ReturnType<typeof useAgentComposerDraft> | undefined;
    function Harness() {
      const thread = useAgentPanelThread({
        userId: 'draft-user',
        scope: 'workspace',
      });
      draft = useAgentComposerDraft({
        userId: 'draft-user',
        scope: 'workspace',
        threadId: thread.threadId,
      });
      return (
        <div>
          <span>{thread.threadId}</span>
          <span>{draft.input}</span>
          <span>{draft.picked?.name}</span>
        </div>
      );
    }
    const render = () =>
      root.render(
        <Provider store={store}>
          <Harness />
        </Provider>,
      );
    try {
      writeActiveThreadId('draft-user', 'remembered-chat', 'workspace');
      act(render);
      act(() => {
        draft?.setInput('My next question');
        draft?.setPicked({ id: 'prompt', source: 'rule', name: 'My prompt' });
      });
      act(() => root.render(null));
      act(render);
      expect(container.textContent).toContain('remembered-chat');
      expect(draft?.input).toBe('My next question');
      expect(draft?.picked?.name).toBe('My prompt');
    } finally {
      act(() => root.unmount());
      container.remove();
      localStorage.clear();
    }
  });
});
