/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { SCRATCH_PAD_ANSWER_MAX_LENGTH } from '@shared-types';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  DocumentScratchPadBox,
  type IDocumentScratchPadBox,
} from './DocumentScratchPadBox';

const pad = {
  sectionIndex: 2,
  heading: 'Clouds',
  question: 'How do clouds form?',
  answer: 'Water vapor cools and condenses.',
};

const stopTrack = vi.fn();
const getUserMedia = vi.fn();

class FakeMediaRecorder extends EventTarget {
  static isTypeSupported = (type: string) => type === 'audio/mp4';
  state = 'inactive';
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  start() {
    this.state = 'recording';
  }
  stop() {
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['voice']) });
    this.dispatchEvent(new Event('stop'));
  }
}

let root: Root;
let container: HTMLElement;

function render(props: Partial<IDocumentScratchPadBox>) {
  act(() => {
    root.render(
      <MemoryRouter>
        <DocumentScratchPadBox
          pad={pad}
          spokenAnswerAccess="included"
          {...props}
        />
      </MemoryRouter>,
    );
  });
}

function button(label: string) {
  return [...container.querySelectorAll('button')].find(
    (item) => item.textContent?.trim() === label,
  );
}

async function click(label: string) {
  await act(async () => {
    button(label)?.click();
    // FileReader answers on a later task.
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

const answerBox = () => container.querySelector('textarea')?.value;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
  getUserMedia.mockResolvedValue({ getTracks: () => [{ stop: stopTrack }] });
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia },
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it('adds each spoken part to the answer without checking it', async () => {
  const onEvaluate = vi.fn();
  const onTranscribe = vi
    .fn<NonNullable<IDocumentScratchPadBox['onTranscribe']>>()
    .mockResolvedValueOnce('Vapor cools.')
    .mockResolvedValueOnce('Then it condenses.');
  render({ onEvaluate, onTranscribe });
  await click('Answer');

  await click('Speak');
  expect(button('Check')?.disabled).toBe(true);
  await click('Stop');
  expect(onTranscribe).toHaveBeenCalledWith(2, pad.question, {
    mimeType: 'audio/m4a',
    audioBase64: btoa('voice'),
  });
  expect(stopTrack).toHaveBeenCalledTimes(1);

  await click('Speak');
  await click('Stop');
  expect(answerBox()).toBe('Vapor cools. Then it condenses.');
  expect(onEvaluate).not.toHaveBeenCalled();
  expect(button('Check')?.disabled).toBe(false);
});

it('discards a cancelled recording and frees the microphone', async () => {
  const onTranscribe = vi.fn();
  render({ onTranscribe });
  await click('Answer');
  await click('Speak');
  await click('Cancel');
  expect(onTranscribe).not.toHaveBeenCalled();
  expect(stopTrack).toHaveBeenCalled();
  expect(button('Speak')).toBeDefined();
});

it('frees the microphone when the question is replaced', async () => {
  const onTranscribe = vi.fn();
  render({ onTranscribe });
  await click('Answer');
  await click('Speak');
  render({ onTranscribe, pad: { ...pad, question: 'What is fog?' } });
  expect(stopTrack).toHaveBeenCalled();
  expect(onTranscribe).not.toHaveBeenCalled();
});

it('sends the same recording again after a failure', async () => {
  const onTranscribe = vi
    .fn<NonNullable<IDocumentScratchPadBox['onTranscribe']>>()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce('Vapor cools.');
  render({ onTranscribe });
  await click('Answer');
  await click('Speak');
  await click('Stop');
  await click('Try again');
  expect(getUserMedia).toHaveBeenCalledTimes(1);
  expect(answerBox()).toBe('Vapor cools.');
});

it('explains how to fix a blocked microphone', async () => {
  getUserMedia.mockRejectedValue(new DOMException('no', 'NotAllowedError'));
  render({ onTranscribe: vi.fn() });
  await click('Answer');
  await click('Speak');
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    'Allow microphone access',
  );
});

it('shows a plan note instead of recording on plans without speaking', async () => {
  render({ onTranscribe: vi.fn(), spokenAnswerAccess: 'locked' });
  await click('Answer');
  await click('Speak');
  expect(getUserMedia).not.toHaveBeenCalled();
  expect(container.textContent).toContain('included in paid plans');
  expect(container.querySelector('a[href="/usage"]')).not.toBeNull();
});

it('keeps an answer that is too long but does not check it', async () => {
  const long = 'a'.repeat(SCRATCH_PAD_ANSWER_MAX_LENGTH + 1);
  render({ onEvaluate: vi.fn(), onTranscribe: async () => long });
  await click('Answer');
  await click('Speak');
  await click('Stop');
  expect(answerBox()).toBe(long);
  expect(button('Check')?.disabled).toBe(true);
  expect(container.textContent).toContain('Shorten it');
});
