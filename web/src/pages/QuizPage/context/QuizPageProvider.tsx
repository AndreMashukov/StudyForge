import React, { ReactNode } from 'react';
import { QuizPageContext } from './QuizPageContext';
import { useFetchQuizData } from './hooks/api/useFetchQuizData';
import { useQuizPageHandlers } from './hooks/useQuizPageHandlers';
import { useQuizPageEffects } from './hooks/useQuizPageEffects';
import { IQuizPageContext } from '../types/IQuizPageContext';
import {
  artifactStudyContext,
  useStudyActivity,
} from '../../../hooks/useStudyActivity';

interface IQuizPageProvider {
  children: ReactNode;
}

export const QuizPageProvider = ({ children }: IQuizPageProvider) => {
  // API hooks - self-contained, access Redux internally
  const quizApi = useFetchQuizData();
  
  // Handler hooks - self-contained business logic
  const handlers = useQuizPageHandlers();

  // Effect hooks - self-contained side effects, manage their own dependencies
  useQuizPageEffects();

  const quiz = quizApi.firestoreQuiz;
  const ready =
    quiz?.id === quizApi.quizId &&
    quizApi.questions.length > 0 &&
    !quizApi.error;
  useStudyActivity(
    artifactStudyContext(
      'player',
      'quiz',
      ready ? quiz?.id : undefined,
      quiz?.directoryId,
    ),
  );

  const contextValue: IQuizPageContext = {
    quizApi,    // Complete API object (no destructuring)
    handlers,   // Complete handlers object
    // DON'T include Redux state - components access directly with useSelector
  };

  return (
    <QuizPageContext.Provider value={contextValue}>
      {children}
    </QuizPageContext.Provider>
  );
};
