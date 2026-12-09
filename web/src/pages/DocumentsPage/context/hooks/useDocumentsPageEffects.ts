import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAppDispatch, useAppSelector } from '../../../../hooks/redux';
import {
  selectSelectedDirectoryId,
  setSelectedDirectory,
} from '../../../../store/slices/directorySlice';
import { useGetDocumentQuery } from '../../../../store/api/Documents';
import { useDirectoryDocumentsRealtimeCache } from '../../../DirectoryDetailPage/hooks/useDirectoryDocumentsRealtimeCache';
import { prefetchDirectoryContents } from '../../utils/prefetchDirectoryContents';
import { useRealtimeDirectorySync } from './useRealtimeDirectorySync';

interface IUseDocumentsPageEffects {
  handlers: {
    handleCreateQuizFromDocument: (documentId: string, directoryId?: string) => void;
  };
}

export const useDocumentsPageEffects = ({
  handlers: { handleCreateQuizFromDocument },
}: IUseDocumentsPageEffects) => {
  const [searchParams, setSearchParams] = useSearchParams();
  const dispatch = useAppDispatch();
  const selectedDirectoryId = useAppSelector(selectSelectedDirectoryId);

  const highlightDocId = searchParams.get('highlight');
  const action = searchParams.get('action');
  const shouldFetchHighlight = Boolean(highlightDocId && action === 'generate-quiz');

  const { data: highlightedDocument } = useGetDocumentQuery(highlightDocId ?? '', {
    skip: !shouldFetchHighlight || !highlightDocId,
  });

  // Sync URL params with Redux state on page load
  useEffect(() => {
    const directoryId = searchParams.get('directoryId');
    if (directoryId) {
      dispatch(setSelectedDirectory(directoryId));
    } else {
      dispatch(setSelectedDirectory(null));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // Only run on mount to read initial URL params

  // Handle URL parameters for auto-quiz generation (lazy single-document fetch)
  useEffect(() => {
    if (!shouldFetchHighlight || !highlightDocId || !highlightedDocument) {
      return;
    }

    handleCreateQuizFromDocument(
      highlightDocId,
      highlightedDocument.directoryId,
    );
    setSearchParams({});
  }, [
    shouldFetchHighlight,
    highlightDocId,
    highlightedDocument,
    handleCreateQuizFromDocument,
    setSearchParams,
  ]);

  // DirectoryRealtimeBridge handles routes outside the Documents page.
  const isDocumentsPage = window.location.pathname === '/documents';
  useRealtimeDirectorySync(isDocumentsPage ? undefined : null, {
    subdirectoriesOnly: true,
  });
  useDirectoryDocumentsRealtimeCache(
    isDocumentsPage ? selectedDirectoryId : null,
    {
      patchArtifactSummaries: false,
      patchDirectoryContents: isDocumentsPage,
    },
  );

  useEffect(() => {
    prefetchDirectoryContents(dispatch, null);
  }, [dispatch]);
};
