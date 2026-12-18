import type { Unsubscribe } from 'firebase/firestore';
import {
  listenAskMessages,
  listenMyAskHistory,
  listenMyTickets,
  listenSupportReads,
  listenTicketMessages,
  writeSupportRead,
  writeSupportReadsBaseline,
  type SupportAskHistoryItem,
  type SupportMessage,
  type SupportTicket,
} from './supportFirestore';
import {
  countUnreadReplies,
  EMPTY_SUPPORT_READS,
  lastSeenMs,
  nextSeenIso,
  sumUnread,
  type SupportReadKind,
  type SupportReads,
} from './supportUnread';

/** Messages are watched for the newest items only, to bound listeners. */
export const SUPPORT_UNREAD_TICKET_LIMIT = 20;
export const SUPPORT_UNREAD_ASK_LIMIT = 10;

export interface SupportUnreadSnapshot {
  tickets: SupportTicket[];
  askHistory: SupportAskHistoryItem[];
  ticketUnread: Record<string, number>;
  askUnread: Record<string, number>;
  ticketUnreadTotal: number;
  askUnreadTotal: number;
  unreadTotal: number;
}

export const EMPTY_SUPPORT_UNREAD: SupportUnreadSnapshot = {
  tickets: [],
  askHistory: [],
  ticketUnread: {},
  askUnread: {},
  ticketUnreadTotal: 0,
  askUnreadTotal: 0,
  unreadTotal: 0,
};

type MessageListener = (
  id: string,
  onNext: (messages: SupportMessage[]) => void,
  onError: () => void,
) => Unsubscribe;

/**
 * One set of Firestore listeners for a user's support tickets, help questions,
 * their messages and their read marks, shared by the sidebar badge and the
 * Support page (ADR 023). Listeners start with the first subscriber and stop
 * with the last.
 */
export class SupportUnreadStore {
  private readonly listeners = new Set<() => void>();
  private snapshot: SupportUnreadSnapshot = EMPTY_SUPPORT_UNREAD;
  private reads: SupportReads = EMPTY_SUPPORT_READS;
  private tickets: SupportTicket[] = [];
  private askHistory: SupportAskHistoryItem[] = [];
  private readonly messages: Record<
    SupportReadKind,
    Record<string, SupportMessage[]>
  > = { tickets: {}, asks: {} };
  private readonly watchers: Record<SupportReadKind, Map<string, Unsubscribe>> =
    { tickets: new Map(), asks: new Map() };
  private unsubscribers: Unsubscribe[] = [];
  private baselineRequested = false;

  constructor(private readonly userId: string) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    if (this.listeners.size === 1) {
      this.start();
    }
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) {
        this.stop();
      }
    };
  };

  getSnapshot = (): SupportUnreadSnapshot => this.snapshot;

  /**
   * Record that a ticket or help question has been seen up to its latest
   * message. A no-op when that is already recorded.
   */
  markRead(
    kind: SupportReadKind,
    id: string,
    messages: SupportMessage[],
  ): void {
    const seenAt = nextSeenIso(this.reads, kind, id, messages);
    if (seenAt === null) {
      return;
    }
    this.reads = {
      ...this.reads,
      [kind]: { ...this.reads[kind], [id]: seenAt },
    };
    this.recompute();
    void writeSupportRead(this.userId, kind, id, seenAt);
  }

  private start(): void {
    this.unsubscribers = [
      listenSupportReads(this.userId, (reads, exists) => {
        this.reads = reads;
        if (!exists && !this.baselineRequested) {
          this.baselineRequested = true;
          void writeSupportReadsBaseline(this.userId);
        }
        this.recompute();
      }),
      listenMyTickets(this.userId, (tickets, savedIds) => {
        this.tickets = tickets;
        // A ticket the server has not stored yet has no readable messages.
        const saved = new Set(savedIds);
        this.syncWatchers(
          'tickets',
          tickets
            .slice(0, SUPPORT_UNREAD_TICKET_LIMIT)
            .map((item) => item.id)
            .filter((id) => saved.has(id)),
          listenTicketMessages,
        );
        this.recompute();
      }),
      listenMyAskHistory(this.userId, (items) => {
        this.askHistory = items;
        this.syncWatchers(
          'asks',
          items.slice(0, SUPPORT_UNREAD_ASK_LIMIT).map((item) => item.id),
          listenAskMessages,
        );
        this.recompute();
      }),
    ];
  }

  private stop(): void {
    for (const unsubscribe of this.unsubscribers) {
      unsubscribe();
    }
    this.unsubscribers = [];
    for (const kind of ['tickets', 'asks'] as const) {
      for (const unsubscribe of this.watchers[kind].values()) {
        unsubscribe();
      }
      this.watchers[kind].clear();
      this.messages[kind] = {};
    }
    this.reads = EMPTY_SUPPORT_READS;
    this.tickets = [];
    this.askHistory = [];
    this.baselineRequested = false;
    this.snapshot = EMPTY_SUPPORT_UNREAD;
  }

  private syncWatchers(
    kind: SupportReadKind,
    ids: string[],
    listen: MessageListener,
  ): void {
    const wanted = new Set(ids);
    const active = this.watchers[kind];
    for (const [id, unsubscribe] of active) {
      if (!wanted.has(id)) {
        unsubscribe();
        active.delete(id);
        delete this.messages[kind][id];
      }
    }
    for (const id of ids) {
      if (active.has(id)) {
        continue;
      }
      const unsubscribe = listen(
        id,
        (messages) => {
          this.messages[kind][id] = messages;
          this.recompute();
        },
        () => {
          // A failed listener is dropped, so the next sync can start it again.
          if (active.get(id) === unsubscribe) {
            active.delete(id);
          }
        },
      );
      active.set(id, unsubscribe);
    }
  }

  private unreadByItem(kind: SupportReadKind): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const [id, messages] of Object.entries(this.messages[kind])) {
      const count = countUnreadReplies(
        messages,
        lastSeenMs(this.reads, kind, id),
      );
      if (count > 0) {
        counts[id] = count;
      }
    }
    return counts;
  }

  private recompute(): void {
    const ticketUnread = this.unreadByItem('tickets');
    const askUnread = this.unreadByItem('asks');
    const ticketUnreadTotal = sumUnread(ticketUnread);
    const askUnreadTotal = sumUnread(askUnread);
    this.snapshot = {
      tickets: this.tickets,
      askHistory: this.askHistory,
      ticketUnread,
      askUnread,
      ticketUnreadTotal,
      askUnreadTotal,
      unreadTotal: ticketUnreadTotal + askUnreadTotal,
    };
    for (const listener of this.listeners) {
      listener();
    }
  }
}

const stores = new Map<string, SupportUnreadStore>();

/** The shared store for a user. */
export function getSupportUnreadStore(userId: string): SupportUnreadStore {
  let store = stores.get(userId);
  if (!store) {
    store = new SupportUnreadStore(userId);
    stores.set(userId, store);
  }
  return store;
}
