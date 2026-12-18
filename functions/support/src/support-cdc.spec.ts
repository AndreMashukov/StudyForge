import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildUsagePeriodKey } from '@shared-types';
import {
  accountSnapshotPayload,
  commandSubmittedPayload,
  projectTicketUpdated,
} from './support-cdc';
import { supportEventContractErrors } from './support-event-contract';

function expectContract(event: unknown): void {
  expect(supportEventContractErrors(event, { strict: true })).toEqual([]);
}

function contractFixture(name: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(
    readFileSync(
      resolve(__dirname, '../contracts/fixtures/valid', name),
      'utf8',
    ),
  );
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${name} is not an event`);
  }
  return { ...parsed };
}

const readPaths: string[] = [];
let usageReadTime: Date | undefined;
const ticketDocs = new Map<string, Record<string, unknown>>();
const evidenceDocs = new Map<string, Record<string, unknown>>();
let failEvidenceRead = false;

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
  get: async (ref: { path: string }) => {
    if (failEvidenceRead) throw new Error('Fixture billing read failed');
    const data = evidenceDocs.get(ref.path) ?? ticketDocs.get(ref.path);
    return {
      exists: data !== undefined,
      data: () => data,
      get: (key: string) => data?.[key],
    };
  },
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

describe('commandSubmittedPayload billing evidence', () => {
  afterEach(() => {
    evidenceDocs.clear();
    failEvidenceRead = false;
  });

  it('attaches the two UTC months for the owner with verified upgrade and collection data', async () => {
    evidenceDocs.set('users/u1', { userGroupId: 'pro' });
    evidenceDocs.set('userGroups/pro', { usageLimitsSetupId: 'pro' });
    evidenceDocs.set('usageLimitsSetups/pro', { monthlyCreditAllowance: 8000 });
    const upgrade = {
      from_plan: 'Standard',
      to_plan: 'Pro',
      effective_at: '2026-12-13T04:38:45.000Z',
      pre_upgrade_overage_credits: 2596,
      pre_upgrade_overage_cents: 6490,
    };
    evidenceDocs.set('users/u1/usagePeriods/2026-12', {
      allowance: 2000,
      spentCredits: 2000,
      spentOverageCredits: 2596,
      overageAmountCents: 6490,
      lastConfirmedUpgrade: upgrade,
    });
    const command = {
      type: 'CreateTicket',
      userId: 'u1',
      billing_evidence: { v: 99 },
      payload: {
        category: 'billing',
        query: 'Did my upgrade clear the overage?',
      },
    };
    const before = await commandSubmittedPayload(
      'ticket',
      command,
      new Date('2026-12-13T04:40:00.000Z'),
    );
    expect(before).toMatchObject({
      user_id: 'u1',
      billing_evidence: {
        v: 1,
        status: 'available',
        current_period_key: '2026-12',
        periods: [
          {
            period_key: '2026-12',
            included_allowance: 8000,
            included_credits_used: 2000,
            included_credits_remaining: 6000,
            overage_credits: 2596,
            accrued_cents: 6490,
            collected_cents: 0,
            collection_status: 'outstanding',
            upgrade,
          },
        ],
      },
    });

    evidenceDocs.set('users/u1/usagePeriods/2026-12', {
      ...evidenceDocs.get('users/u1/usagePeriods/2026-12'),
      invoicedOverageAmountCents: 6490,
    });
    evidenceDocs.set('users/u1/usagePeriods/2027-01', {
      overageAmountCents: 2.5,
      pendingOverageInvoice: {
        id: 'private-attempt',
        invoiceId: 'private-invoice',
      },
    });
    const after = await commandSubmittedPayload(
      'ticket',
      command,
      new Date('2027-01-02T10:40:00.000Z'),
    );
    expect(after).toMatchObject({
      billing_evidence: {
        current_period_key: '2027-01',
        periods: [
          {
            period_key: '2027-01',
            accrued_cents: 3,
            collection_status: 'in_progress',
          },
          {
            period_key: '2026-12',
            included_credits_remaining: null,
            collected_cents: 6490,
            collection_status: 'collected',
            upgrade,
          },
        ],
      },
    });
    expect(JSON.stringify(after)).not.toContain('private-invoice');
    expectContract(before);
    expectContract(after);
  });

  it('publishes the ticket when a billing read fails, for every ticket category', async () => {
    failEvidenceRead = true;
    const command = { type: 'CreateTicket', userId: 'u1' };
    const now = new Date('2026-12-13T04:40:00.000Z');
    for (const category of ['billing', 'bug']) {
      const ticket = await commandSubmittedPayload(
        'ticket',
        { ...command, payload: { category } },
        now,
      );
      expect(ticket).toMatchObject({
        event_type: 'command.submitted',
        billing_evidence: { status: 'unavailable', periods: [] },
      });
      expectContract(ticket);
    }
  });

  it('attaches evidence to a bug ticket and never to an Ask', async () => {
    const now = new Date('2026-12-13T04:40:00.000Z');
    const bug = await commandSubmittedPayload(
      'ticket',
      { type: 'CreateTicket', userId: 'u1', payload: { category: 'bug' } },
      now,
    );
    expect(bug).toMatchObject({
      billing_evidence: { v: 1, current_period_key: '2026-12' },
    });
    expectContract(bug);
    const ask = await commandSubmittedPayload(
      'ask',
      { type: 'AskHowItWorks', userId: 'u1', payload: { query: 'How?' } },
      now,
    );
    expect(ask).not.toHaveProperty('billing_evidence');
    expectContract(ask);
  });
});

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
    expectContract(payload);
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

  it('projects the contract ticket.updated fixture', async () => {
    const event = contractFixture('ticket-updated.json');
    await projectTicketUpdated(event);

    expect(ticketDocs.get(`supportTickets/${event.ticket_id}`)).toMatchObject({
      userId: event.user_id,
      category: event.category,
      status: 'closed',
      closedBy: event.closed_by,
      write_id: event.write_id,
      lastMessagePreview: 'The overage was from usage before your upgrade.',
    });
    expect(
      [...ticketDocs.keys()].filter((key) => key.includes('/messages/')),
    ).toHaveLength(2);
  });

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
