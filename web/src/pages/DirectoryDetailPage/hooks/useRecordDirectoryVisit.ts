import { useEffect, useRef } from 'react';
import type { Directory } from '@shared-types';
import { useAuth } from '../../../contexts/AuthContext';
import { recordLibraryDirectoryVisit } from '../../../utils/libraryDirectoryHistory';

interface IDirectoryVisit {
  userId: string;
  directoryId: string;
}

export function useRecordDirectoryVisit(
  directoryId: string | null,
  directory: Directory | undefined,
): void {
  const { user } = useAuth();
  const userId = user?.uid;
  const lastVisit = useRef<IDirectoryVisit | null>(null);

  useEffect(() => {
    // RTK Query can briefly return the previous directory during navigation.
    if (
      !userId ||
      !directoryId ||
      directory?.id !== directoryId ||
      directory.userId !== userId
    ) {
      return;
    }
    if (
      lastVisit.current?.directoryId === directoryId &&
      lastVisit.current.userId === userId
    ) {
      return;
    }

    lastVisit.current = { userId, directoryId };
    recordLibraryDirectoryVisit(userId, directoryId);
  }, [userId, directoryId, directory]);
}
