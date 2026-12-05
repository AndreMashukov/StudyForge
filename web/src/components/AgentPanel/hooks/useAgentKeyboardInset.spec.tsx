/** @vitest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { useAgentKeyboardInset } from './useAgentKeyboardInset';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it('accounts for the keyboard at normal scale and ignores pinch zoom', () => {
  const viewport = Object.assign(new EventTarget(), {
    height: 400,
    offsetTop: 20,
    scale: 1,
  });
  vi.stubGlobal('visualViewport', viewport);
  vi.stubGlobal('innerHeight', 800);
  const container = document.createElement('div');
  const root = createRoot(container);
  function Harness({ enabled = true }: { enabled?: boolean }) {
    return <span>{useAgentKeyboardInset(enabled)}</span>;
  }
  try {
    act(() => root.render(<Harness />));
    expect(container.textContent).toBe('380');
    act(() => {
      viewport.scale = 2;
      viewport.dispatchEvent(new Event('resize'));
    });
    expect(container.textContent).toBe('0');
    act(() => {
      viewport.scale = 1;
      viewport.offsetTop = 0;
      viewport.dispatchEvent(new Event('scroll'));
    });
    expect(container.textContent).toBe('400');
    act(() => root.render(<Harness enabled={false} />));
    expect(container.textContent).toBe('0');
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
