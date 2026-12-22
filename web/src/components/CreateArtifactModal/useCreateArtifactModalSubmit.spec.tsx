/** @vitest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useCreateArtifactModalSubmit } from './useCreateArtifactModalSubmit';
import type { CreateArtifactFormSchema } from './createArtifactModalSchemas';

const mockGenerateFlashcards = vi.hoisted(() => vi.fn());
vi.mock('../../store/api/Flashcards/FlashcardsApi', () => ({
  useGenerateFlashcardsMutation: () => [mockGenerateFlashcards],
}));
vi.mock('../../store/api/Quiz/QuizApi', () => ({ useGenerateQuizMutation: () => [vi.fn()] }));
vi.mock('../../store/api/SlideDecks/SlideDecksApi', () => ({ useGenerateSlideDeckMutation: () => [vi.fn()] }));
vi.mock('../../store/api/DiagramQuiz/DiagramQuizApi', () => ({ useGenerateDiagramQuizMutation: () => [vi.fn()] }));
vi.mock('../../store/api/SequenceQuiz/SequenceQuizApi', () => ({ useGenerateSequenceQuizMutation: () => [vi.fn()] }));
vi.mock('../../store/api/MatchQuiz/MatchQuizApi', () => ({ useGenerateMatchQuizMutation: () => [vi.fn()] }));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe('flashcard prompt selection submission', () => {
  beforeEach(() => vi.clearAllMocks());

  it('waits for both default prompt selections and preserves intentionally empty selections', () => {
    const root = createRoot(document.createElement('div'));
    let submit: ((form: CreateArtifactFormSchema) => boolean) | undefined;
    function Harness() {
      submit = useCreateArtifactModalSubmit({ artifactType: 'cards', directoryId: 'python', documents: [] }).submit;
      return null;
    }
    try {
      act(() => root.render(<Harness />));
      expect(submit?.({ documentIds: ['doc'] })).toBe(false);
      expect(submit?.({ documentIds: ['doc'], ruleIds: ['mandarin'] })).toBe(false);
      expect(mockGenerateFlashcards).not.toHaveBeenCalled();

      expect(submit?.({ documentIds: ['doc'], ruleIds: ['mandarin'], descriptionRuleIds: ['pronunciation'] })).toBe(true);
      expect(mockGenerateFlashcards).toHaveBeenLastCalledWith({
        documentIds: ['doc'], directoryId: 'python', ruleResolutionMode: 'explicit-only',
        ruleIds: ['mandarin'], descriptionRuleIds: ['pronunciation'],
      });

      expect(submit?.({ documentIds: ['doc'], ruleIds: [], descriptionRuleIds: [] })).toBe(true);
      expect(mockGenerateFlashcards).toHaveBeenLastCalledWith({
        documentIds: ['doc'], directoryId: 'python', ruleResolutionMode: 'explicit-only',
        ruleIds: [], descriptionRuleIds: [],
      });
    } finally {
      act(() => root.unmount());
    }
  });
});
