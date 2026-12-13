import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { z } from 'zod';
import { buildUsagePeriodKey } from '@shared-types';

const ticketSchema = z.object({
  staff_context: z.object({
    billing_evidence: z
      .object({ v: z.literal(1), current_period_key: z.string() })
      .nullable()
      .optional(),
    snapshot_missing: z.boolean(),
    snapshot: z
      .object({
        period_key: z.string().nullable(),
        spend_is_current: z.boolean(),
        included_credits: z.number(),
        spent_credits: z.number(),
      })
      .passthrough()
      .nullable(),
    copilot_error: z.string().nullable(),
  }),
  suggested_reply: z.string().nullable(),
  suggested_citations: z.array(z.string()),
  messages: z.array(z.object({ author_type: z.string() })),
  progress: z
    .object({
      steps: z.array(z.object({ id: z.string(), detail: z.string() })),
    })
    .passthrough(),
});

interface IScenario {
  name: string;
  period: string | null;
  storedPeriod: string | null;
  current: boolean;
}

function localUrl(value: string): URL {
  const url = new URL(value);
  assert.equal(url.protocol, 'http:', 'Only local HTTP endpoints are allowed');
  assert.ok(
    ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname),
    'This test writes fixtures and requires loopback endpoints',
  );
  return url;
}

async function main(): Promise<void> {
  for (const key of [
    'FIRESTORE_EMULATOR_HOST',
    'FIREBASE_AUTH_EMULATOR_HOST',
  ]) {
    const host = process.env[key];
    assert.ok(host, `${key} is required; refusing to access production`);
    localUrl(`http://${host}`);
  }
  const base = localUrl(
    process.env.SUPPORT_LOCAL_URL || 'http://127.0.0.1:8000',
  );
  const projectId =
    process.env.NX_PUBLIC_FIREBASE_PROJECT_ID || 'study-forge-202604';
  const app = initializeApp({ projectId });
  const db = getFirestore(app);
  const auth = getAuth(app);
  const email = 'snapshot-staff@example.com';
  const password = 'Test123456!';
  const staffUid = 'snapshot-local-staff';
  try {
    const users = await auth.getUsers([{ uid: staffUid }]);
    if (!users.users.length) {
      await auth.createUser({
        uid: staffUid,
        email,
        password,
        emailVerified: true,
      });
    }
    await auth.setCustomUserClaims(staffUid, { role: 'admin' });
    const signIn = await fetch(
      `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-api-key-for-emulator`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, returnSecureToken: true }),
      },
    );
    assert.equal(signIn.status, 200, 'Staff emulator login failed');
    const { idToken } = z
      .object({ idToken: z.string() })
      .parse(await signIn.json());

    const { accountSnapshotPayload, commandSubmittedPayload } = await import(
      '../support/src/support-cdc'
    );
    const now = new Date();
    const current = buildUsagePeriodKey(now);
    const previous = buildUsagePeriodKey(
      new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)),
    );
    const scenarios: IScenario[] = [
      {
        name: 'current',
        period: current,
        storedPeriod: current,
        current: true,
      },
      {
        name: 'stale',
        period: previous,
        storedPeriod: previous,
        current: false,
      },
      { name: 'legacy', period: null, storedPeriod: null, current: false },
      {
        name: 'malformed',
        period: '2026-13',
        storedPeriod: null,
        current: false,
      },
    ];
    const review: Record<string, string> = {};
    async function deliver(payload: Record<string, unknown>): Promise<void> {
      const response = await fetch(new URL('/pubsub/push', base), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: {
            data: Buffer.from(JSON.stringify(payload)).toString('base64'),
          },
        }),
      });
      assert.equal(
        response.status,
        204,
        `Local push failed: ${await response.text()}`,
      );
    }
    async function ticket(userId: string, label: string) {
      const id = randomUUID();
      await deliver({
        v: 1,
        event_type: 'command.submitted',
        type: 'CreateTicket',
        command_id: id,
        user_id: userId,
        user_email: email,
        payload: {
          category: 'billing',
          query: `Snapshot integration: ${label}`,
        },
      });
      const response = await fetch(new URL(`/api/tickets/${id}`, base), {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      assert.equal(response.status, 200, 'Staff ticket lookup failed');
      review[label] = new URL(`/staff/tickets/${id}`, base).href;
      return ticketSchema.parse(await response.json());
    }
    await db
      .collection('usageLimitsSetups')
      .doc('snapshot-local-plan')
      .set({ monthlyCreditAllowance: 150 });
    for (const scenario of scenarios) {
      const uid = `snapshot-local-${scenario.name}`;
      const user = db.collection('users').doc(uid);
      await user.set({ email });
      await user.collection('billing').doc('current').set({
        subscriptionStatus: 'active',
        billingStatus: 'active',
        subscriptionUsageLimitsSetupId: 'snapshot-local-plan',
      });
      await user
        .collection('usagePeriods')
        .doc(current)
        .set({ spentCredits: 12 });
      const event = await accountSnapshotPayload(uid, db);
      assert.ok(event);
      assert.equal(event.period_key, current);
      assert.equal(event.spent_credits, 12);
      assert.equal(event.included_credits, 150);
      assert.equal(
        buildUsagePeriodKey(new Date(String(event.updated_at))),
        current,
      );
      if (scenario.period === null) delete event.period_key;
      else event.period_key = scenario.period;
      if (!scenario.current) event.spent_credits = 140;
      await deliver(event);
      // Equal and older deliveries must not replace the accepted snapshot.
      await deliver({ ...event, period_key: previous, spent_credits: 999 });
      await deliver({
        ...event,
        updated_at: '2000-01-01T00:00:00Z',
        spent_credits: 998,
      });
      const result = await ticket(uid, scenario.name);
      const snapshot = result.staff_context.snapshot;
      assert.ok(snapshot);
      assert.equal(result.staff_context.copilot_error, null);
      assert.equal(snapshot.period_key, scenario.storedPeriod);
      assert.equal(snapshot.spend_is_current, scenario.current);
      assert.equal(snapshot.spent_credits, scenario.current ? 12 : 140);
      assert.equal(snapshot.included_credits, 150);
      assert.ok(result.suggested_reply?.includes('as of '));
      if (scenario.current) {
        assert.ok(
          result.suggested_reply?.includes(`spent credits (${current}): 12`),
        );
      } else {
        assert.ok(
          result.suggested_reply?.includes('not recorded for this period'),
        );
        assert.ok(
          result.suggested_reply?.includes(
            `last recorded: 140 in ${scenario.storedPeriod || 'an unknown period'}`,
          ),
        );
      }
      console.log(`PASS ${scenario.name}: ${review[scenario.name]}`);
      if (scenario.name === 'stale') {
        const frozenUrl = new URL(review.stale).pathname.replace(
          '/staff/tickets/',
          '/api/tickets/',
        );
        await deliver({
          ...event,
          period_key: current,
          spent_credits: 7,
          updated_at: new Date(
            new Date(String(event.updated_at)).getTime() + 1,
          ).toISOString(),
        });
        const response = await fetch(new URL(frozenUrl, base), {
          headers: { Authorization: `Bearer ${idToken}` },
        });
        const frozen = ticketSchema.parse(await response.json());
        assert.equal(frozen.staff_context.snapshot?.period_key, previous);
        assert.equal(frozen.staff_context.snapshot?.spend_is_current, false);
        const fresh = await ticket(uid, 'after-refresh');
        assert.equal(fresh.staff_context.snapshot?.period_key, current);
        assert.equal(fresh.staff_context.snapshot?.spent_credits, 7);
        assert.equal(fresh.staff_context.snapshot?.spend_is_current, true);
        console.log('PASS ticket context stays frozen after snapshot refresh');
      }
    }
    const missing = await ticket('snapshot-local-missing', 'missing');
    assert.equal(missing.staff_context.snapshot_missing, true);
    assert.equal(missing.staff_context.snapshot, null);
    console.log(`PASS missing: ${review.missing}`);

    const billingTicketId = randomUUID();
    const billingUserId = `snapshot-local-billing-${billingTicketId}`;
    const billingUser = db.collection('users').doc(billingUserId);
    await Promise.all([
      billingUser.set({ userGroupId: 'snapshot-local-billing-pro' }),
      db.collection('userGroups').doc('snapshot-local-billing-pro').set({
        usageLimitsSetupId: 'snapshot-local-billing-pro',
      }),
      db.collection('usageLimitsSetups').doc('snapshot-local-billing-pro').set({
        monthlyCreditAllowance: 8000,
      }),
      billingUser
        .collection('usagePeriods')
        .doc('2026-12')
        .set({
          spentCredits: 2000,
          spentOverageCredits: 2596,
          overageAmountCents: 6490,
          lastConfirmedUpgrade: {
            from_plan: 'Standard',
            to_plan: 'Pro',
            effective_at: '2026-12-13T04:38:45.000Z',
            pre_upgrade_overage_credits: 2596,
            pre_upgrade_overage_cents: 6490,
          },
        }),
    ]);
    const billingCommand = await commandSubmittedPayload(
      billingTicketId,
      {
        type: 'CreateTicket',
        userId: billingUserId,
        payload: {
          category: 'billing',
          query:
            'I upgraded from Standard to Pro. Was I charged for the overage? How many included credits do I have left?',
        },
      },
      new Date('2026-12-13T04:40:00.000Z'),
      db,
    );
    await deliver(billingCommand);
    await deliver(billingCommand);
    const billingResponse = await fetch(
      new URL(`/api/tickets/${billingTicketId}`, base),
      {
        headers: { Authorization: `Bearer ${idToken}` },
      },
    );
    assert.equal(billingResponse.status, 200);
    const billingTicket = ticketSchema.parse(await billingResponse.json());
    assert.equal(
      billingTicket.staff_context.billing_evidence?.current_period_key,
      '2026-12',
    );
    assert.equal(billingTicket.staff_context.copilot_error, null);
    assert.deepEqual(
      billingTicket.messages.map((message) => message.author_type),
      ['user'],
    );
    assert.deepEqual(billingTicket.suggested_citations, [
      'Plan changes and pay-as-you-go',
    ]);
    assert.ok(
      billingTicket.suggested_reply?.startsWith('Dear StudyForge member,\n\n'),
    );
    assert.ok(
      billingTicket.suggested_reply?.endsWith(
        'Kind regards,\nStudyForge Support',
      ),
    );
    for (const fact of [
      '2,596 pay-as-you-go credits',
      '$64.90',
      'we haven’t charged',
      'expect to bill it on January 1',
      '6,000 included credits remaining',
    ]) {
      assert.ok(
        billingTicket.suggested_reply?.includes(fact),
        `Missing from billing draft: ${fact}`,
      );
    }
    review.billing = new URL(`/staff/tickets/${billingTicketId}`, base).href;
    console.log('PASS billing evidence → cited private draft');

    const unauthorized = await fetch(
      new URL(`/api/tickets/${billingTicketId}`, base),
    );
    assert.equal(unauthorized.status, 401);
    await writeFile(
      '/tmp/sf-snapshot-integration.json',
      JSON.stringify(review, null, 2),
    );
    console.log(`Staff login: ${email} / ${password}`);
    console.log(
      'PASS producer → local push → Postgres → copilot → staff API; duplicate/older events rejected.',
    );
  } finally {
    await db.terminate();
    await deleteApp(app);
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
