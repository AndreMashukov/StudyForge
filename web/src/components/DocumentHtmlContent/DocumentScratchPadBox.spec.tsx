/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { SCRATCH_PAD_QUESTION_CHANGED_CODE } from '@shared-types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DocumentScratchPadBox,
  type IDocumentScratchPadBox,
} from './DocumentScratchPadBox';

const pad = {
  sectionIndex: 0,
  heading: 'Clouds',
  question: 'How do clouds form?',
  answer: 'Water vapor cools and condenses.',
};

function renderPad(
  onEvaluate: NonNullable<IDocumentScratchPadBox['onEvaluate']>,
  onSaveAnswer?: IDocumentScratchPadBox['onSaveAnswer'],
) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      <MemoryRouter>
        <DocumentScratchPadBox
          pad={pad}
          onEvaluate={onEvaluate}
          onSaveAnswer={onSaveAnswer}
        />
      </MemoryRouter>,
    );
  });
  return { container, root };
}

function click(container: HTMLElement, label: string) {
  [...container.querySelectorAll('button')]
    .find((button) => button.textContent === label)
    ?.click();
}

async function submit(container: HTMLElement, answer: string) {
  act(() => click(container, 'Answer'));
  act(() => typeAnswer(container, answer));
  await act(async () => {
    click(container, 'Check');
    await Promise.resolve();
  });
}

function typeAnswer(container: HTMLElement, value: string) {
  const textarea = container.querySelector('textarea');
  if (!(textarea instanceof HTMLTextAreaElement)) {
    throw new Error('Missing answer textarea');
  }
  const setter = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    'value',
  )?.set;
  setter?.call(textarea, value);
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
  textarea.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('DocumentScratchPadBox grading feedback', () => {
  let root: Root | undefined;

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    document.body.innerHTML = '';
    root = undefined;
  });

  it('does not show a score for a draft edited while grading is pending', async () => {
    let finish: (result: { score: number }) => void = () => undefined;
    const pending = new Promise<{ score: number }>((resolve) => {
      finish = resolve;
    });
    const view = renderPad(() => pending);
    root = view.root;

    act(() => {
      const typeButton = [...view.container.querySelectorAll('button')].find(
        (button) => button.textContent === 'Answer',
      );
      typeButton?.click();
    });
    act(() => {
      typeAnswer(view.container, 'Clouds form in the sky.');
    });
    act(() => {
      const check = [...view.container.querySelectorAll('button')].find(
        (button) => button.textContent === 'Check',
      );
      check?.click();
    });
    act(() => {
      typeAnswer(view.container, 'Clouds are made entirely of solid granite.');
    });

    await act(async () => {
      finish({ score: 10 });
      await pending;
    });

    expect(view.container.textContent).toContain(
      'Clouds are made entirely of solid granite.',
    );
    expect(view.container.textContent).not.toContain('Score:');
  });

  it('clears a score when the graded draft is edited', async () => {
    const view = renderPad(async () => ({ score: 10 }));
    root = view.root;

    act(() => {
      const typeButton = [...view.container.querySelectorAll('button')].find(
        (button) => button.textContent === 'Answer',
      );
      typeButton?.click();
    });
    act(() => {
      typeAnswer(view.container, 'Clouds form in the sky.');
    });
    await act(async () => {
      const check = [...view.container.querySelectorAll('button')].find(
        (button) => button.textContent === 'Check',
      );
      check?.click();
      await Promise.resolve();
    });

    expect(view.container.textContent).toContain('Score:');
    expect(view.container.textContent).toContain('10');

    act(() => {
      typeAnswer(view.container, 'A different unsent draft');
    });

    expect(view.container.textContent).toContain('A different unsent draft');
    expect(view.container.textContent).not.toContain('Score:');
  });

  it('sends the question the learner saw and links to the saved note', async () => {
    const onEvaluate = vi.fn(async () => ({
      score: 4,
      note: { status: 'saved' as const, noteId: 'note-1' },
    }));
    const view = renderPad(onEvaluate);
    root = view.root;
    await submit(view.container, 'They form in the sky.');

    expect(onEvaluate).toHaveBeenCalledWith(
      0,
      pad.question,
      'They form in the sky.',
    );
    expect(view.container.querySelector('a')?.getAttribute('href')).toBe(
      '/note/note-1',
    );
    expect(view.container.textContent).not.toContain('not saved');
  });

  it('explains that the question was replaced', async () => {
    const view = renderPad(async () => {
      throw { data: { code: SCRATCH_PAD_QUESTION_CHANGED_CODE } };
    });
    root = view.root;
    await submit(view.container, 'They form in the sky.');

    expect(view.container.textContent).toContain('This question was replaced');
  });

  it('reports an unsaved answer and retries without grading again', async () => {
    const attempt = {
      id: '5f0c7d52-2c1a-4b51-9c0e-0d6f3f6f7a11',
      question: pad.question,
      answer: 'They form in the sky.',
      score: 4,
    };
    const onEvaluate = vi.fn(async () => ({
      score: 4,
      note: { status: 'failed' as const, attempt },
    }));
    const onSaveAnswer = vi
      .fn<NonNullable<IDocumentScratchPadBox['onSaveAnswer']>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ noteId: 'note-1' });
    const view = renderPad(onEvaluate, onSaveAnswer);
    root = view.root;
    await submit(view.container, attempt.answer);

    expect(view.container.textContent).toContain('Score:');
    expect(view.container.textContent).toContain('not saved to Notes');
    expect(view.container.querySelector('a')).toBeNull();

    await act(async () => click(view.container, 'Save again'));
    expect(view.container.textContent).toContain('not saved to Notes');

    await act(async () => click(view.container, 'Save again'));
    expect(view.container.textContent).not.toContain('not saved to Notes');
    expect(view.container.querySelector('a')?.getAttribute('href')).toBe(
      '/note/note-1',
    );
    expect(onSaveAnswer).toHaveBeenLastCalledWith(0, attempt);
    expect(onEvaluate).toHaveBeenCalledTimes(1);
  });

  it('keeps offering the retry after the learner edits their answer', async () => {
    const view = renderPad(
      async () => ({
        score: 4,
        note: {
          status: 'failed',
          attempt: {
            id: '5f0c7d52-2c1a-4b51-9c0e-0d6f3f6f7a11',
            question: pad.question,
            answer: 'First',
            score: 4,
          },
        },
      }),
      async () => ({ noteId: 'note-1' }),
    );
    root = view.root;
    await submit(view.container, 'First');
    act(() => typeAnswer(view.container, 'Second'));

    expect(view.container.textContent).toContain('not saved to Notes');
  });
});
