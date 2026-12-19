import { configureStore, type Middleware } from '@reduxjs/toolkit';
import { afterEach, expect, it, vi } from 'vitest';
import { baseApi } from '../baseApi';
import { scratchPadApi } from './scratchPadApi';
import {
  dropSpokenAnswerClip,
  holdSpokenAnswerClip,
} from './spokenAnswerClips';

const mocks = vi.hoisted(() => ({ callCallable: vi.fn() }));
vi.mock('../../../services/callableClient', () => ({
  callCallable: mocks.callCallable,
}));

afterEach(() => vi.clearAllMocks());

it('sends a recording without copying it into Redux', async () => {
  mocks.callCallable.mockResolvedValue({
    success: true,
    data: { text: 'Lipids.' },
  });
  const actions: unknown[] = [];
  const record: Middleware = () => (next) => (action) => {
    actions.push(action);
    return next(action);
  };
  const store = configureStore({
    reducer: { [baseApi.reducerPath]: baseApi.reducer },
    middleware: (getDefault) => getDefault().concat(baseApi.middleware, record),
  });

  const clipId = holdSpokenAnswerClip({
    audioBase64: 'Vk9JQ0U=',
    mimeType: 'audio/webm',
  });
  const request = store.dispatch(
    scratchPadApi.endpoints.transcribeScratchPadAnswer.initiate({
      documentId: 'cells',
      sectionIndex: 0,
      question: 'What forms a membrane?',
      clipId,
    }),
  );
  await request.unwrap();
  dropSpokenAnswerClip(clipId);
  request.reset();

  expect(mocks.callCallable).toHaveBeenCalledWith(
    'transcribeScratchPadAnswer',
    {
      documentId: 'cells',
      sectionIndex: 0,
      question: 'What forms a membrane?',
      audioBase64: 'Vk9JQ0U=',
      mimeType: 'audio/webm',
    },
    60_000,
  );
  expect(actions.length).toBeGreaterThan(1);
  expect(JSON.stringify(actions)).not.toContain('Vk9JQ0U=');
  expect(JSON.stringify(store.getState())).not.toContain('Lipids.');
});
