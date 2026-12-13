import Stripe from 'stripe';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createBillingCheckoutSession,
  handleStripeBillingWebhook,
} from '@study-forge/backend-core/services/billing-service';

const { createSession, refreshUsageSummary, retrieveSubscription } = vi.hoisted(
  () => ({
    createSession: vi.fn(),
    refreshUsageSummary: vi.fn(),
    retrieveSubscription: vi.fn(),
  }),
);

vi.mock('stripe', async (importOriginal) => {
  const { default: Sdk } = await importOriginal<typeof import('stripe')>();
  return {
    default: class {
      static errors = Sdk.errors;
      static webhooks = Sdk.webhooks;
      webhooks = Sdk.webhooks;
      subscriptions = { list: () => [], retrieve: retrieveSubscription };
      checkout = {
        sessions: {
          list: () => [],
          create: createSession,
          retrieve: async (id: string) => ({
            id,
            status: 'open',
            url: 'https://checkout.example/session',
          }),
        },
      };
    },
  };
});

vi.mock('@study-forge/backend-core/services/usage-limits-service', () => ({
  getUserUsageSummary: refreshUsageSummary,
}));

type TestFields = Record<string, unknown>;
interface ITestReference {
  path: string;
  id: string;
  parent: { doc: (name: string) => ITestReference };
  collection: (name: string) => { doc: (id: string) => ITestReference };
  get: () => Promise<ReturnType<typeof snapshot>>;
  firestore: { collection: typeof collection };
}

const docs = new Map<string, TestFields>();

function snapshot(path: string) {
  const data = docs.get(path);
  return {
    id: path.split('/').at(-1) ?? '',
    exists: !!data,
    data: () => data,
    get: (field: string) => data?.[field],
  };
}

function collection(path: string) {
  return {
    doc: (id: string) => ref(`${path}/${id}`),
    where: (field: string, _operation: '==', value: unknown) => ({
      limit: (size: number) => ({
        get: async () => {
          const matches = [...docs.entries()]
            .filter(([key, data]) =>
              key.startsWith(`${path}/`) &&
              !key.slice(path.length + 1).includes('/') &&
              data[field] === value,
            )
            .slice(0, size)
            .map(([key]) => snapshot(key));
          return { size: matches.length, empty: !matches.length, docs: matches };
        },
      }),
    }),
  };
}

function ref(path: string): ITestReference {
  return {
    path,
    id: path.split('/').at(-1) ?? '',
    parent: collection(path.slice(0, path.lastIndexOf('/'))),
    collection: (name) => collection(`${path}/${name}`),
    get: async () => snapshot(path),
    firestore: { collection },
  };
}

const transaction = {
  get: (doc: ITestReference) => doc.get(),
  set: (doc: ITestReference, fields: TestFields, options?: { merge: boolean }) =>
    docs.set(doc.path, options?.merge ? { ...docs.get(doc.path), ...fields } : fields),
  update: (doc: ITestReference, fields: TestFields) =>
    docs.set(doc.path, { ...docs.get(doc.path), ...fields }),
  delete: (doc: ITestReference) => docs.delete(doc.path),
};

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { delete: () => Symbol('delete') },
  getFirestore: () => ({
    collection,
    runTransaction: <T>(run: (tx: typeof transaction) => Promise<T>) =>
      run(transaction),
  }),
}));

const billingPath = 'users/learner/billing/current';
const checkoutPath = 'users/learner/billing/checkout';
const billing = {
  stripeCustomerId: 'cus_current',
  subscriptionStatus: 'active',
  billingStatus: 'active',
  payAsYouGoEnabled: true,
};
const stripeSecretKey = 'sk_test_billing_fixture';

beforeEach(() => {
  vi.resetAllMocks();
  docs.clear();
  docs.set(billingPath, billing);
});

afterEach(() => vi.useRealTimers());

async function deliverInvoice(
  type: 'invoice.payment_failed' | 'invoice.paid',
  fields: TestFields,
) {
  const payload = JSON.stringify({
    type,
    data: { object: { customer: 'cus_current', parent: null, ...fields } },
  });
  const stripeWebhookSecret = 'whsec_billing_fixture';
  const signature = Stripe.webhooks.generateTestHeaderString({
    payload,
    secret: stripeWebhookSecret,
  });
  await handleStripeBillingWebhook({
    rawBody: Buffer.from(payload),
    signature,
    stripeSecretKey,
    stripeWebhookSecret,
  });
}

describe('standalone overage invoices', () => {
  it.each([
    { usagePeriodKey: '2026-11' },
    { studyforgeOverageAttempt: 'attempt' },
  ])('disables pay-as-you-go on payment failure with %o', async (marker) => {
    await deliverInvoice('invoice.payment_failed', {
      metadata: { userId: 'learner', ...marker },
    });

    expect(docs.get(billingPath)).toMatchObject({
      ...billing,
      payAsYouGoEnabled: false,
    });
    expect(refreshUsageSummary).toHaveBeenCalledWith('learner');
  });

  it('ignores unrelated, paid, and previous-customer standalone invoices', async () => {
    const metadata = { userId: 'learner', usagePeriodKey: '2026-11' };
    await deliverInvoice('invoice.payment_failed', {
      metadata: { userId: 'learner' },
    });
    await deliverInvoice('invoice.paid', { metadata });
    await deliverInvoice('invoice.payment_failed', {
      customer: 'cus_previous',
      metadata,
    });

    expect(docs.get(billingPath)).toEqual(billing);
    expect(refreshUsageSummary).not.toHaveBeenCalled();
  });

  it('keeps subscription invoice failures on the existing reconciliation path', async () => {
    retrieveSubscription.mockResolvedValue({
      customer: 'cus_previous',
      metadata: { userId: 'learner' },
    });
    await deliverInvoice('invoice.payment_failed', {
      parent: { subscription_details: { subscription: 'sub_previous' } },
      metadata: { userId: 'learner', usagePeriodKey: '2026-11' },
    });

    expect(retrieveSubscription).toHaveBeenCalledWith('sub_previous');
    expect(docs.get(billingPath)).toEqual(billing);
  });
});

it('preserves the pre-upgrade balance when Stripe redelivers the activation', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-13T04:38:45.000Z'));
  const periodPath = 'users/learner/usagePeriods/2026-12';
  docs.set('users/learner', { userGroupId: 'standard' });
  docs.set('userGroups/standard', { usageLimitsSetupId: 'standard' });
  docs.set('usageLimitsSetups/standard', { name: 'Standard', monthlyCreditAllowance: 2000 });
  docs.set('userGroups/pro', { usageLimitsSetupId: 'pro' });
  docs.set('usageLimitsSetups/pro', {
    name: 'Pro',
    monthlyCreditAllowance: 8000,
    monthlyPriceCents: 2900,
    stripePriceId: 'price_pro',
    storageLimitBytes: 1000,
    dailySlideDeckLimit: 25,
  });
  docs.set(periodPath, { spentCredits: 2000, spentOverageCredits: 2596, overageAmountCents: 6490 });
  retrieveSubscription.mockResolvedValue({
    id: 'sub_pro',
    customer: 'cus_current',
    metadata: { userId: 'learner' },
    items: { data: [{ price: { id: 'price_pro' } }] },
    status: 'active',
  });
  const invoice = { parent: { subscription_details: { subscription: 'sub_pro' } } };
  await deliverInvoice('invoice.paid', invoice);

  const upgrade = {
    from_plan: 'Standard',
    to_plan: 'Pro',
    effective_at: '2026-12-13T04:38:45.000Z',
    pre_upgrade_overage_credits: 2596,
    pre_upgrade_overage_cents: 6490,
  };
  expect(docs.get('users/learner')?.userGroupId).toBe('pro');
  expect(docs.get(periodPath)).toMatchObject({ spentCredits: 2000, lastConfirmedUpgrade: upgrade });

  vi.setSystemTime(new Date('2026-12-13T04:39:45.000Z'));
  docs.set(periodPath, { ...docs.get(periodPath), spentOverageCredits: 2600 });
  await deliverInvoice('invoice.paid', invoice);
  expect(docs.get(periodPath)).toMatchObject({ spentOverageCredits: 2600, lastConfirmedUpgrade: upgrade });
  expect(docs.get(periodPath)).not.toHaveProperty('hasMultipleConfirmedUpgrades');
});

function checkout(priceId: string) {
  docs.set('usageLimitsSetups/pro', {
    name: 'Pro',
    isPublicPlan: true,
    stripePriceId: priceId,
    monthlyCreditAllowance: 8_000,
    monthlyPriceCents: 2_900,
    storageLimitBytes: 1_000,
    dailySlideDeckLimit: 8,
  });
  return createBillingCheckoutSession({
    userId: 'learner',
    usageLimitsSetupId: 'pro',
    stripeSecretKey,
    successUrl: 'https://studyforge.example/usage',
    cancelUrl: 'https://studyforge.example/usage',
  });
}

describe('Checkout reservations', () => {
  it('releases a rejected reservation so a corrected price can start Checkout', async () => {
    const invalidPrice = new Stripe.errors.StripeInvalidRequestError({
      message: 'Price is archived',
      statusCode: 400,
    });
    createSession
      .mockRejectedValueOnce(invalidPrice)
      .mockResolvedValueOnce({ id: 'cs_valid' });

    await expect(checkout('price_archived')).rejects.toBe(invalidPrice);
    expect(docs.has(checkoutPath)).toBe(false);
    await expect(checkout('price_valid')).resolves.toBe(
      'https://checkout.example/session',
    );
    expect(createSession.mock.calls[1]?.[0]).toMatchObject({
      line_items: [{ price: 'price_valid' }],
    });
    expect(createSession.mock.calls[1]?.[1]).not.toEqual(
      createSession.mock.calls[0]?.[1],
    );
  });

  it('leaves a newer reservation in place after a rejected create', async () => {
    const invalidPrice = new Stripe.errors.StripeInvalidRequestError({
      message: 'Price is archived',
      statusCode: 400,
    });
    createSession.mockImplementationOnce(() => {
      docs.set(checkoutPath, { ...docs.get(checkoutPath), id: 'new_attempt' });
      throw invalidPrice;
    });

    await expect(checkout('price_archived')).rejects.toBe(invalidPrice);
    expect(docs.get(checkoutPath)?.id).toBe('new_attempt');
  });

  it.each([
    [
      'connection errors',
      new Stripe.errors.StripeConnectionError({ message: 'Timeout' }),
    ],
    [
      'idempotency conflicts',
      new Stripe.errors.StripeInvalidRequestError({
        message: 'Request still running',
        statusCode: 409,
      }),
    ],
  ])(
    'reuses the reservation and idempotency key after %s',
    async (_label, error) => {
      createSession
        .mockRejectedValueOnce(error)
        .mockResolvedValueOnce({ id: 'cs_recovered' });

      await expect(checkout('price_pro')).rejects.toBe(error);
      expect(docs.has(checkoutPath)).toBe(true);
      await expect(checkout('price_pro')).resolves.toBe(
        'https://checkout.example/session',
      );
      expect(createSession.mock.calls[1]).toEqual(createSession.mock.calls[0]);
    },
  );
});
