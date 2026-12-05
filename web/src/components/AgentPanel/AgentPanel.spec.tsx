/** @vitest-environment jsdom */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import agentComposer from '../../store/slices/agentComposerSlice';
import ui from '../../store/slices/uiSlice';
import type { IAgentChatMessage, IAgentPanel } from './IAgentPanel';
import type { useAgentConversation } from './hooks/useAgentConversation';
import type { useAgentPromptSlashMenu } from './hooks/useAgentPromptSlashMenu';
import { AgentPanel } from './AgentPanel';

const { start, state } = vi.hoisted(() => ({
  start: vi.fn(),
  state: { working: false, hasReply: false },
}));
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'focus-user' } }),
}));
vi.mock('../../contexts/FullscreenContext', () => ({
  useAppFullscreen: () => ({ isAppFullscreen: false }),
}));
vi.mock('./useAgentLocationContext', () => ({
  useAgentLocationContext: () => null,
}));
vi.mock('./hooks/useIsMobileOverlay', () => ({
  useIsMobileOverlay: () => false,
}));
vi.mock('./hooks/useAgentPanelEffects', () => ({
  useAgentPanelEffects: () => undefined,
}));
vi.mock('../../store/api/AgentThread', () => ({
  useStartAgentTurnMutation: () => [start],
  useCancelAgentTurnMutation: () => [vi.fn(), { isLoading: false }],
  useListAgentThreadsQuery: () => ({
    data: { threads: [] },
    isLoading: false,
    refetch: vi.fn(),
  }),
  agentThreadApi: {
    util: { invalidateTags: () => ({ type: 'test/invalidate' }) },
  },
}));
vi.mock('./hooks/useAgentConversation', () => ({
  useAgentConversation: (
    input: Parameters<typeof useAgentConversation>[0],
  ) => ({
    entries:
      input.pendingTurn || state.hasReply
        ? [
            {
              id: 'message',
              role: 'assistant',
              content: 'Reply',
              createdAt: '',
              executedActions: [],
              proposedDeletes: [],
              referencedItems: [],
            },
          ]
        : [],
    threadData: undefined,
    threadError: undefined,
    isThreadLoading: false,
    isThreadFetching: false,
    turn: null,
    isWorking: Boolean(input.pendingTurn) || state.working,
  }),
}));
vi.mock('./hooks/useAgentPromptSlashMenu', () => ({
  useAgentPromptSlashMenu: (
    input: Parameters<typeof useAgentPromptSlashMenu>[0],
  ) => ({
    picked: input.picked,
    setPicked: input.setPicked,
    isOpen: false,
    defaultShortcuts: [],
    handleDismiss: vi.fn(),
    handleOpen: vi.fn(),
    handleKeyDown: () => false,
    handleSelect: vi.fn(),
    handleChange: (event: React.ChangeEvent<HTMLTextAreaElement>) =>
      input.setValue(event.target.value),
  }),
}));
vi.mock('../ui/Button', () => ({
  Button: ({
    children,
    onClick,
    type,
    disabled,
    'aria-label': label,
  }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      aria-label={label}
    >
      {children}
    </button>
  ),
}));
vi.mock('../ui/Textarea', () => ({
  Textarea: (props: React.ComponentPropsWithRef<'textarea'>) => (
    <textarea {...props} />
  ),
}));
vi.mock('./AgentContextPill', () => ({
  AgentContextPill: () => null,
  AgentRestoreContextPill: () => null,
}));
vi.mock('./AgentPromptChip', () => ({ AgentPromptChip: () => null }));
vi.mock('./AgentPromptMenu', () => ({ AgentPromptMenu: () => null }));
vi.mock('./AgentThreadHistoryMenu', () => ({
  AgentThreadHistoryMenu: () => null,
}));
vi.mock('./AgentQuestionCard', () => ({ AgentQuestionCard: () => null }));
vi.mock('./AgentChatMessage', () => ({
  AgentChatMessage: (props: IAgentChatMessage) => (
    <div>
      <button onClick={props.onReviseProposal}>Revise</button>
      <button onClick={props.onRefreshProposal}>Refresh</button>
      <button
        onClick={() =>
          props.onRetryArtifact?.({
            id: 'quiz-123',
            itemType: 'quiz',
            title: 'Cell biology',
          })
        }
      >
        Retry artifact
      </button>
      <button onClick={props.onRecoverResponse}>Continue</button>
    </div>
  ),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root | undefined;
let container: HTMLDivElement;
function mount(props: IAgentPanel = {}) {
  const store = configureStore({ reducer: { agentComposer, ui } });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root?.render(
      <Provider store={store}>
        <AgentPanel {...props} />
      </Provider>,
    ),
  );
  const textarea = container.querySelector('textarea');
  if (!textarea) throw new Error('Expected the composer textarea');
  return { store, textarea };
}
function click(text: string) {
  const button = [...container.querySelectorAll('button')].find(
    (node) => node.textContent === text,
  );
  if (!button) throw new Error(`Missing button: ${text}`);
  act(() => button.click());
}
beforeEach(() => {
  state.working = false;
  state.hasReply = false;
  start
    .mockReset()
    .mockReturnValue({ unwrap: () => Promise.resolve({ success: true }) });
  localStorage.clear();
});
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
});

it('keeps the same focused textarea after Enter sends the first message', async () => {
  const { textarea } = mount({ initialInput: 'First request' });
  expect(container.textContent).toContain('What would you like to work on?');
  textarea.focus();
  await act(async () => {
    textarea.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
    await Promise.resolve();
  });
  expect(start).toHaveBeenCalledTimes(1);
  expect(container.querySelector('textarea')).toBe(textarea);
  expect(document.activeElement).toBe(textarea);
  expect(textarea.value).toBe('');
  expect(container.querySelector('[role="log"]')?.textContent).toContain(
    'Continue',
  );
});

it.each(['Revise', 'Refresh', 'Retry artifact', 'Continue'])(
  'inserts %s once, keeps the draft, and focuses the composer',
  (label) => {
    state.hasReply = true;
    const { textarea } = mount({ initialInput: 'My existing details' });
    click(label);
    const first = textarea.value;
    click(label);
    expect(textarea.value).toBe(first);
    expect(first).toContain('My existing details');
    expect(document.activeElement).toBe(textarea);
    if (label === 'Retry artifact') {
      expect(first).toContain('Cell biology');
      expect(first).toContain('type: quiz, ID: quiz-123');
    }
  },
);

it('keeps a full draft intact and focuses it when a suggestion cannot fit', () => {
  state.hasReply = true;
  const text = 'x'.repeat(9999);
  const { textarea } = mount({ initialInput: text });
  click('Continue');
  expect(textarea.value).toBe(text);
  expect(document.activeElement).toBe(textarea);
});

it('hides the approval note in pinned chats while keeping the running drafting note', () => {
  mount({ pinnedThreadId: 'starter' });
  expect(container.textContent).not.toContain(
    'Library changes wait for your approval.',
  );
  state.working = true;
  act(() =>
    root?.render(
      <Provider store={configureStore({ reducer: { agentComposer, ui } })}>
        <AgentPanel pinnedThreadId="starter" />
      </Provider>,
    ),
  );
  expect(container.textContent).toContain(
    'Draft freely. Send your next message when this response finishes.',
  );
});
