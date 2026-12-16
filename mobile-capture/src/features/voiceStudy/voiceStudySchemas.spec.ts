import { expect, it, vi } from 'vitest';
import {
  startDocumentVoiceSessionResponseSchema,
  voiceStudyNoteMetadataSchema,
} from '@shared-types';

vi.mock('zod', () => import('zod/v3'));

it('loads the shared Voice Study room and note contracts with mobile Zod', () => {
  expect(
    startDocumentVoiceSessionResponseSchema.safeParse({
      success: true,
      callId: 'a0897a7a-3e62-4bb2-a39d-17accfd6c357',
      joinUrl: 'https://voice-test.daily.co/room',
      partialDocument: false,
      quizEnabled: true,
    }).success,
  ).toBe(true);
  expect(
    voiceStudyNoteMetadataSchema.safeParse({
      documentId: 'study-document',
      documentTitle: 'Machine Learning',
      directoryId: null,
      endedAt: '2026-12-16T05:00:00.000Z',
    }).success,
  ).toBe(true);
});
