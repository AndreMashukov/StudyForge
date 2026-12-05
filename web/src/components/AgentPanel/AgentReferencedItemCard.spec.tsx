/** @vitest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { AgentReferencedItem } from '@shared-types';
import { AgentReferencedItemCard } from './AgentReferencedItemCard';

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'user' } }),
}));
vi.mock('../../store/api/AgentThread', () => ({
  useGetAgentGenerationStatusQuery: query,
}));
vi.mock('../ui/Button', () => ({
  Button: ({
    children,
    onClick,
  }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button onClick={onClick}>{children}</button>
  ),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it('uses a neutral fallback and passes the resolved artifact title to retry', () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  const onRetry = vi.fn();
  const item: AgentReferencedItem = {
    id: 'quiz-123',
    itemType: 'quiz',
    title: '',
  };
  try {
    query.mockReturnValue({ data: undefined, isError: false });
    act(() =>
      root.render(<AgentReferencedItemCard item={item} onRetry={onRetry} />),
    );
    expect(container.querySelector('h4')?.textContent).toBe('Quiz');
    query.mockReturnValue({
      data: { title: 'Cell biology', status: 'Generation failed' },
      isError: false,
    });
    act(() =>
      root.render(<AgentReferencedItemCard item={item} onRetry={onRetry} />),
    );
    expect(container.querySelector('h4')?.textContent).toBe('Cell biology');
    act(() => container.querySelector('button')?.click());
    expect(onRetry).toHaveBeenCalledWith({
      id: 'quiz-123',
      itemType: 'quiz',
      title: 'Cell biology',
    });
  } finally {
    act(() => root.unmount());
  }
});
