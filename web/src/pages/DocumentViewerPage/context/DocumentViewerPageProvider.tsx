import React, { useRef, ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { DocumentViewerPageContext } from './DocumentViewerPageContext';
import { IDocumentViewerPageContext } from '../types/IDocumentViewerPageContext';
import { useFetchDocumentData } from './hooks/api/useFetchDocumentData';
import { useFetchDocumentContentData } from './hooks/api/useFetchDocumentContentData';
import { useSpokenAnswerAccess } from './hooks/api/useSpokenAnswerAccess';
import { useDocumentViewerPageHandlers } from './hooks/useDocumentViewerPageHandlers';
import { useDocumentViewerPageEffects } from './hooks/useDocumentViewerPageEffects';
import {
  artifactStudyContext,
  useStudyActivity,
} from '../../../hooks/useStudyActivity';

interface DocumentViewerPageProviderProps {
  children: ReactNode;
}

export const DocumentViewerPageProvider: React.FC<DocumentViewerPageProviderProps> = ({ 
  children 
}) => {
  const { documentId } = useParams<{ documentId: string }>();
  const contentRef = useRef<HTMLDivElement>(null);

  // API hooks - self-contained, access Redux internally
  const documentApi = useFetchDocumentData(documentId);
  const contentApi = useFetchDocumentContentData(documentId);

  const spokenAnswerAccess = useSpokenAnswerAccess(
    Boolean(documentApi.data?.scratchPads?.length),
  );

  // Handler hooks - self-contained business logic
  const handlers = useDocumentViewerPageHandlers({ 
    document: documentApi.data, 
    contentRef,
    content: contentApi.data?.content,
  });

  // Effect hooks - self-contained side effects, manage their own dependencies
  useDocumentViewerPageEffects();

  useStudyActivity(
    artifactStudyContext(
      'reader',
      'document',
      !documentApi.error && !contentApi.error && contentApi.currentData?.content
        ? documentId
        : undefined,
      documentApi.currentData?.directoryId,
    ),
  );

  const contextValue: IDocumentViewerPageContext = {
    documentApi,    // Complete API object (no destructuring)
    contentApi,     // Complete API object (no destructuring)
    handlers,       // Complete handlers object
    spokenAnswerAccess,
    contentRef,
    // DON'T include Redux state - components access directly with useSelector
  };

  return (
    <DocumentViewerPageContext.Provider value={contextValue}>
      {children}
    </DocumentViewerPageContext.Provider>
  );
};
