import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildUsagePeriodKey } from '@shared-types';
import { accountSnapshotPayload, projectTicketUpdated } from './support-cdc';

const readPaths: string[] = [];
let usageReadTime: Date | undefined;
const ticketDocs = new Map<string, Record<string, unknown>>();

function docRef(path: string) {
  return {
    path,
    collection: (name: string) => collectionRef(`${path}/${name}`),
    set: async (data: Record<string, unknown>) => ticketDocs.set(path, data),
    get: async () => {
      readPaths.push(path);
      if (path.includes('/usagePeriods/') && usageReadTime) {
        vi.setSystemTime(usageReadTime);
      }
      return {
        exists: true,
        data: () =>
          path.includes('/usagePeriods/') ? { spentCredits: 12 } : {},
      };
    },
  };
}

function collectionRef(path: string) {
  return { doc: (id: string) => docRef(`${path}/${id}`) };
}

const ticketTransaction = {
  get: async (ref: { path: string }) => ({
    data: () => ticketDocs.get(ref.path),
  }),
  set: (
    ref: { path: string },
    data: Record<string, unknown>,
    options?: { merge: boolean },
  ) => {
    ticketDocs.set(
      ref.path,
      options?.merge ? { ...ticketDocs.get(ref.path), ...data } : data,
    );
  },
};

vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({
    collection: (name: string) => collectionRef(name),
    runTransaction: async (
      update: (transaction: typeof ticketTransaction) => Promise<boolean>,
    ) => update(ticketTransaction),
  }),
}));

describe('accountSnapshotPayload', () => {
  afterEach(() => {
    vi.useRealTimers();
    readPaths.length = 0;
    usageReadTime = undefined;
  });

  it('stamps the usage period that spent credits were read from', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-30T23:59:59.000Z'));

    const payload = await accountSnapshotPayload('u1');
    const periodKey = buildUsagePeriodKey(new Date());

    expect(payload).toMatchObject({
      period_key: periodKey,
      updated_at: '2026-11-30T23:59:59.000Z',
      spent_credits: 12,
    });
    expect(readPaths).toContain(`users/u1/usagePeriods/${periodKey}`);
  });

  it('keeps the period and timestamp consistent when the usage read crosses rollover', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-31T23:59:59.999Z'));
    usageReadTime = new Date('2027-01-01T00:00:00.001Z');

    const payload = await accountSnapshotPayload('u1');

    expect(payload).toMatchObject({
      period_key: '2026-12',
      updated_at: '2026-12-31T23:59:59.999Z',
    });
    expect(readPaths).toContain('users/u1/usagePeriods/2026-12');
    expect(readPaths).not.toContain('users/u1/usagePeriods/2027-01');
  });
});

describe('projectTicketUpdated', () => {
  afterEach(() => ticketDocs.clear());

  it('preserves closure and the final reply when an older open snapshot arrives', async () => {
    const ticket = {
      ticket_id: 't1',
      user_id: 'u1',
      status: 'open',
      write_id: 'before-close',
      messages: [
        { id: 'm1', body: 'Question', created_at: '2026-12-09T01:00:00Z' },
      ],
    };
    const finalReply = {
      id: 'm2',
      body: 'Staff reply',
      author_type: 'staff',
      created_at: '2026-12-09T01:01:00Z',
    };
    await projectTicketUpdated(ticket);
    await projectTicketUpdated({
      ...ticket,
      status: 'closed',
      closed_at: '2026-12-09T01:02:00Z',
      closed_by: 'staff',
      write_id: 'after-close',
      messages: [...ticket.messages, finalReply],
    });
    await projectTicketUpdated(ticket);

    expect(ticketDocs.get('supportTickets/t1')).toMatchObject({
      status: 'closed',
      closedAt: '2026-12-09T01:02:00Z',
      closedBy: 'staff',
      write_id: 'after-close',
      lastMessagePreview: 'Staff reply',
    });
    expect(ticketDocs.get('supportTickets/t1/messages/m2')).toMatchObject({
      body: 'Staff reply',
      authorType: 'staff',
    });
  });
});
