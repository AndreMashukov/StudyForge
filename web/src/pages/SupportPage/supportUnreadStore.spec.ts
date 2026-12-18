import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupportMessage, SupportTicket } from './supportFirestore';

type TicketsCallback = (tickets: SupportTicket[], savedIds: string[]) => void;
type MessagesCallback = (messages: SupportMessage[]) => void;

interface IMessageWatch {
  id: string;
  onNext: MessagesCallback;
  onError: () => void;
  stopped: boolean;
}

const fake = vi.hoisted(() => ({
  tickets: null as TicketsCallback | null,
  watches: [] as IMessageWatch[],
}));

vi.mock('./supportFirestore', () => ({
  listenSupportReads: () => () => undefined,
  listenMyAskHistory: () => () => undefined,
  listenAskMessages: () => () => undefined,
  writeSupportRead: async () => undefined,
  writeSupportReadsBaseline: async () => undefined,
  listenMyTickets: (_userId: string, onNext: TicketsCallback) => {
    fake.tickets = onNext;
    return () => undefined;
  },
  listenTicketMessages: (
    id: string,
    onNext: MessagesCallback,
    onError: () => void,
  ) => {
    const watch = { id, onNext, onError, stopped: false };
    fake.watches.push(watch);
    return () => {
      watch.stopped = true;
    };
  },
}));

const { SupportUnreadStore } = await import('./supportUnreadStore');

function ticket(id: string): SupportTicket {
  return {
    id,
    title: id,
    category: 'bug',
    status: 'open',
    createdAt: null,
    updatedAt: null,
    lastMessagePreview: null,
  };
}

function emitTickets(ids: string[], savedIds: string[]): void {
  fake.tickets?.(ids.map(ticket), savedIds);
}

function watchedIds(): string[] {
  return fake.watches.filter((watch) => !watch.stopped).map((watch) => watch.id);
}

describe('SupportUnreadStore ticket message watchers', () => {
  beforeEach(() => {
    fake.tickets = null;
    fake.watches = [];
  });

  it('waits for the server to store a new ticket before reading its messages', () => {
    const store = new SupportUnreadStore('u1');
    const stop = store.subscribe(() => undefined);

    emitTickets(['new', 'old'], ['old']);
    expect(watchedIds()).toEqual(['old']);

    emitTickets(['new', 'old'], ['new', 'old']);
    expect(watchedIds()).toEqual(['old', 'new']);
    stop();
  });

  it('starts a failed watcher again on the next tickets snapshot', () => {
    const store = new SupportUnreadStore('u1');
    const stop = store.subscribe(() => undefined);

    emitTickets(['t1'], ['t1']);
    fake.watches[0].onError();
    expect(fake.watches).toHaveLength(1);

    emitTickets(['t1'], ['t1']);
    expect(fake.watches.map((watch) => watch.id)).toEqual(['t1', 't1']);

    fake.watches[1].onNext([
      {
        id: 'm1',
        authorType: 'staff',
        body: 'Fixed',
        createdAt: '2026-12-18T10:00:00.000Z',
      },
    ]);
    expect(store.getSnapshot().ticketUnread).toEqual({ t1: 1 });
    stop();
  });
});
