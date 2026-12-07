import { useCallback, useSyncExternalStore } from 'react';
import { useAuth } from '../contexts/AuthContext';
import {
  EMPTY_SUPPORT_UNREAD,
  getSupportUnreadStore,
  type SupportUnreadSnapshot,
} from '../pages/SupportPage/supportUnreadStore';
import type { SupportMessage } from '../pages/SupportPage/supportFirestore';
import type { SupportReadKind } from '../pages/SupportPage/supportUnread';

const noopSubscribe = (): (() => void) => () => undefined;
const emptySnapshot = (): SupportUnreadSnapshot => EMPTY_SUPPORT_UNREAD;

export interface ISupportUnread extends SupportUnreadSnapshot {
  /** Mark a ticket or help question as seen up to its latest message. */
  markRead: (
    kind: SupportReadKind,
    id: string,
    messages: SupportMessage[],
  ) => void;
}

/**
 * Support tickets, help questions and their unread reply counts (ADR 023).
 * All callers share one set of listeners. With `enabled` false nothing is
 * listened to.
 */
export function useSupportUnread(enabled = true): ISupportUnread {
  const { user } = useAuth();
  const userId = enabled ? (user?.uid ?? null) : null;
  const store = userId ? getSupportUnreadStore(userId) : null;
  const snapshot = useSyncExternalStore(
    store ? store.subscribe : noopSubscribe,
    store ? store.getSnapshot : emptySnapshot,
  );
  const markRead = useCallback(
    (kind: SupportReadKind, id: string, messages: SupportMessage[]) => {
      store?.markRead(kind, id, messages);
    },
    [store],
  );
  return { ...snapshot, markRead };
}
