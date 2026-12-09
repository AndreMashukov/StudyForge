import React from 'react';
import { FlashcardSetPageContext } from './FlashcardSetPageContext';
import { IFlashcardSetPageContext } from '../types/IFlashcardSetPageContext';
import { useFetchFlashcardSetData } from './hooks/api/useFetchFlashcardSetData';
import { useFlashcardSetPageHandlers } from './hooks/useFlashcardSetPageHandlers';
import {
  artifactStudyContext,
  useStudyActivity,
} from '../../../hooks/useStudyActivity';
import { useFlashcardSetPageEffects } from './hooks/useFlashcardSetPageEffects';

interface FlashcardSetPageProviderProps {
  children: React.ReactNode;
}

export const FlashcardSetPageProvider: React.FC<FlashcardSetPageProviderProps> = ({ children }) => {
  const api = useFetchFlashcardSetData();
  const handlers = useFlashcardSetPageHandlers(api.flashcardSet);
  const ready = Boolean(api.flashcardSet?.flashcards?.length) && !api.error;

  useStudyActivity(
    artifactStudyContext(
      'player',
      'flashcardSet',
      ready ? api.flashcardSet?.id : undefined,
      api.flashcardSet?.directoryId,
    ),
  );

  useFlashcardSetPageEffects(api.flashcardSet);

  const contextValue: IFlashcardSetPageContext = { api, handlers };

  return (
    <FlashcardSetPageContext.Provider value={contextValue}>
      {children}
    </FlashcardSetPageContext.Provider>
  );
};
