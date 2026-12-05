/** @vitest-environment jsdom */
import React, { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import agentComposer from '../../../store/slices/agentComposerSlice';
import { useAgentComposerDraft } from './useAgentComposerDraft';
import { useAgentPanelHandlers } from './useAgentPanelHandlers';
import type { AgentPromptContext, IAgentPromptMenuItem } from '@shared-types';
import type { IAgentPendingTurn } from './useAgentConversation';
import { clearThreadStarting, isThreadStarting } from '../agentThreadStarts';

const { start, cancel } = vi.hoisted(() => ({
  start: vi.fn(),
  cancel: vi.fn(),
}));
vi.mock('../../../store/api/AgentThread', () => ({
  useStartAgentTurnMutation: () => [start],
  useCancelAgentTurnMutation: () => [cancel, { isLoading: false }],
  agentThreadApi: {
    util: { invalidateTags: () => ({ type: 'test/invalidate' }) },
  },
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root | undefined;
let actions: ReturnType<typeof useAgentPanelHandlers> | undefined;
let draftActions: ReturnType<typeof useAgentComposerDraft> | undefined;
let selectedId: string | undefined;
let activeContext: AgentPromptContext | undefined;
let setContext: ((value: AgentPromptContext | undefined) => void) | undefined;

function Harness() {
  const [context, setActiveContext] = useState(activeContext);
  setContext = setActiveContext;
  const [threadId, setThreadId] = useState<string>();
  const [, setPending] = useState<IAgentPendingTurn | null>(null);
  const [, setError] = useState<string | null>(null);
  const draft = useAgentComposerDraft({
    userId: 'test-user',
    scope: 'workspace',
    threadId,
  });
  draftActions = draft;
  selectedId = threadId;
  actions = useAgentPanelHandlers({
    scope: 'workspace',
    threadId,
    activePromptContext: context,
    turn: null,
    isWorking: false,
    selectThread: setThreadId,
    rememberThread: () => undefined,
    setPendingTurn: setPending,
    setInput: draft.setInput,
    setAgentPrompt: draft.setPicked,
    restoreSendDraft: draft.restoreSendDraft,
    promoteDraft: draft.promoteDraft,
    clearRetriedDraft: draft.clearRetriedDraft,
    setError,
  });
  return <span>{draft.input}</span>;
}

function mount() {
  const store = configureStore({ reducer: { agentComposer } });
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root?.render(
      <Provider store={store}>
        <Harness />
      </Provider>,
    ),
  );
  return { store, container };
}

describe('agent send and draft recovery', () => {
  it('keeps a newly acknowledged thread protected until a client read confirms it', async () => {
    start.mockImplementationOnce(() => ({
      unwrap: () => Promise.resolve({ success: true }),
    }));
    mount();
    await act(async () => {
      await actions?.handleSend('A new conversation');
    });
    if (!selectedId) throw new Error('Expected a selected new thread');
    expect(isThreadStarting(selectedId)).toBe(true);
    clearThreadStarting(selectedId);
    expect(isThreadStarting(selectedId)).toBe(false);
  });
  beforeEach(() => {
    activeContext = undefined;
    start.mockReset();
    cancel.mockReset();
  });
  afterEach(() => {
    act(() => root?.unmount());
    document.body.innerHTML = '';
    root = undefined;
    actions = undefined;
    draftActions = undefined;
  });

  it('keeps a follow-up draft after start fails and retries with the same request IDs', async () => {
    let rejectStart: ((reason: Error) => void) | undefined;
    start.mockImplementationOnce(() => ({
      unwrap: () =>
        new Promise((_resolve, reject) => {
          rejectStart = reject;
        }),
    }));
    const { container } = mount();
    let sending: Promise<void> | undefined;
    act(() => {
      sending = actions?.handleSend('Original request');
    });
    expect(selectedId).toBeTruthy();
    act(() => draftActions?.setInput('My next question'));
    await act(async () => {
      rejectStart?.(new Error('Network unavailable'));
      await sending;
    });
    expect(container.textContent).toBe('My next question');
    expect(actions?.hasFailedSend).toBe(true);
    start.mockImplementationOnce(() => ({
      unwrap: () => Promise.resolve({ success: true }),
    }));
    await act(async () => {
      actions?.handleRetrySend();
      await Promise.resolve();
    });
    expect(start).toHaveBeenCalledTimes(2);
    expect(start.mock.calls[1][0].turnId).toBe(start.mock.calls[0][0].turnId);
    expect(start.mock.calls[1][0].threadId).toBe(
      start.mock.calls[0][0].threadId,
    );
    expect(container.textContent).toBe('My next question');
  });

  it('clears a restored failed message and prompt only after a successful retry', async () => {
    const prompt: IAgentPromptMenuItem = {
      id: 'organize',
      source: 'blueprint',
      name: 'Organize',
    };
    start.mockImplementationOnce(() => ({
      unwrap: () => Promise.reject(new Error('Offline')),
    }));
    mount();
    await act(async () => {
      await actions?.handleSend('Original request', { agentPrompt: prompt });
    });
    expect(draftActions?.input).toBe('Original request');
    expect(draftActions?.picked).toEqual(prompt);
    let resolveRetry: (() => void) | undefined;
    start.mockImplementationOnce(() => ({
      unwrap: () =>
        new Promise<void>((resolve) => {
          resolveRetry = resolve;
        }),
    }));
    act(() => actions?.handleRetrySend());
    expect(draftActions?.input).toBe('Original request');
    await act(async () => {
      resolveRetry?.();
      await Promise.resolve();
    });
    expect(draftActions?.input).toBe('');
    expect(draftActions?.picked).toBeNull();
    expect(start.mock.calls[1][0].turnId).toBe(start.mock.calls[0][0].turnId);
  });

  it('preserves a different follow-up typed while the retry is running', async () => {
    start.mockImplementationOnce(() => ({
      unwrap: () => Promise.reject(new Error('Offline')),
    }));
    mount();
    await act(async () => {
      await actions?.handleSend('Original request');
    });
    let resolveRetry: (() => void) | undefined;
    start.mockImplementationOnce(() => ({
      unwrap: () =>
        new Promise<void>((resolve) => {
          resolveRetry = resolve;
        }),
    }));
    act(() => actions?.handleRetrySend());
    act(() => draftActions?.setInput('A different follow-up'));
    await act(async () => {
      resolveRetry?.();
      await Promise.resolve();
    });
    expect(draftActions?.input).toBe('A different follow-up');
  });

  it.each(['unchanged', 'removed', 'changed', 'approvals', 'prompt source'])(
    'matches a manual resend against its %s context and options',
    async (change) => {
      activeContext = { type: 'document', documentId: 'doc1', label: 'Source' };
      const prompt: IAgentPromptMenuItem = {
        id: 'prompt',
        source: 'blueprint',
        name: 'Prompt',
      };
      start.mockImplementationOnce(() => ({
        unwrap: () => Promise.reject(new Error('Offline')),
      }));
      mount();
      await act(async () => {
        await actions?.handleSend('Original request', {
          agentPrompt: prompt,
          libraryChangeApprovals: true,
        });
      });
      if (change === 'removed') act(() => setContext?.(undefined));
      if (change === 'changed')
        act(() =>
          setContext?.({
            type: 'document',
            documentId: 'doc2',
            label: 'Other source',
          }),
        );
      start.mockImplementationOnce(() => ({
        unwrap: () => Promise.resolve({ success: true }),
      }));
      await act(async () => {
        await actions?.handleSend('Original request', {
          agentPrompt:
            change === 'prompt source' ? { ...prompt, source: 'rule' } : prompt,
          libraryChangeApprovals: change === 'approvals' ? false : true,
        });
      });
      const original = start.mock.calls[0][0];
      const resent = start.mock.calls[1][0];
      if (change === 'unchanged') {
        expect(resent.turnId).toBe(original.turnId);
        expect(resent.threadId).toBe(original.threadId);
      } else {
        expect(resent.turnId).not.toBe(original.turnId);
      }
      if (change === 'removed') expect(resent.promptContext).toBeUndefined();
      if (change === 'changed')
        expect(resent.promptContext.documentId).toBe('doc2');
      if (change === 'approvals')
        expect(resent.libraryChangeApprovals).toBe(false);
    },
  );

  it('does not cancel an active request when selecting another conversation', async () => {
    let resolveStart: (() => void) | undefined;
    start.mockImplementationOnce(() => ({
      unwrap: () =>
        new Promise<void>((resolve) => {
          resolveStart = resolve;
        }),
    }));
    mount();
    let sending: Promise<void> | undefined;
    act(() => {
      sending = actions?.handleSend('Read this');
    });
    act(() => actions?.handleSelectThread('another-chat'));
    await act(async () => {
      resolveStart?.();
      await sending;
    });
    expect(cancel).not.toHaveBeenCalled();
    expect(selectedId).toBe('another-chat');
  });
});
