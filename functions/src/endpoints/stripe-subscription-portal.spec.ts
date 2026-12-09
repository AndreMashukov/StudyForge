import type Stripe from 'stripe';
import { describe, expect, it } from 'vitest';
import {
  buildDowngradeScheduleUpdate,
  scheduledCancellationAt,
} from '@study-forge/backend-core/services/stripe-subscription-portal';

describe('Stripe cancellation projection', () => {
  const items = { data: [{ current_period_end: 2_000 }] };

  it('supports flexible and classic cancellation dates', () => {
    expect(
      scheduledCancellationAt({
        status: 'active',
        cancel_at: 2_000,
        cancel_at_period_end: false,
        items,
      }),
    ).toBe(2_000);
    expect(
      scheduledCancellationAt({
        status: 'active',
        cancel_at: null,
        cancel_at_period_end: true,
        items,
      }),
    ).toBe(2_000);
  });

  it('excludes an ended subscription from pending management', () => {
    expect(
      scheduledCancellationAt({
        status: 'canceled',
        cancel_at: 2_000,
        cancel_at_period_end: true,
        items,
      }),
    ).toBeUndefined();
  });
});

describe('Stripe downgrade schedule', () => {
  const current: Stripe.SubscriptionSchedule.Phase = {
    start_date: 1_000,
    end_date: 2_000,
    currency: 'usd',
    collection_method: 'charge_automatically',
    default_payment_method: 'pm_example',
    discounts: [{ coupon: null, discount: 'di_example', promotion_code: null }],
    metadata: { userId: 'learner' },
    items: [
      {
        price: 'price_pro',
        plan: 'price_pro',
        quantity: 1,
        billing_thresholds: null,
        discounts: [],
        metadata: null,
      },
    ],
    add_invoice_items: [],
    application_fee_percent: null,
    billing_cycle_anchor: null,
    billing_thresholds: null,
    description: null,
    invoice_settings: null,
    on_behalf_of: null,
    proration_behavior: 'create_prorations',
    transfer_data: null,
    trial_end: null,
  };
  const schedule: Parameters<typeof buildDowngradeScheduleUpdate>[0] = {
    status: 'active',
    current_phase: { start_date: 1_000, end_date: 2_000 },
    phases: [current],
  };

  it('preserves the active phase and changes the price at renewal without proration', () => {
    const update = buildDowngradeScheduleUpdate(
      schedule,
      'price_pro',
      'price_standard',
      2_000,
      'attempt',
    );
    expect(update).toMatchObject({
      end_behavior: 'release',
      proration_behavior: 'none',
      phases: [
        {
          end_date: 2_000,
          default_payment_method: 'pm_example',
          items: [{ price: 'price_pro' }],
        },
        {
          start_date: 2_000,
          duration: { interval: 'month', interval_count: 1 },
          metadata: { userId: 'learner' },
          discounts: [{ discount: 'di_example' }],
          items: [{ price: 'price_standard', quantity: 1 }],
          proration_behavior: 'none',
        },
      ],
    });
  });

  it('rejects a stale quote and preserves an existing future phase', () => {
    expect(
      buildDowngradeScheduleUpdate(
        schedule,
        'price_pro',
        'price_standard',
        1_999,
        'attempt',
      ),
    ).toBeUndefined();
    const withFuture = {
      ...schedule,
      phases: [current, { ...current, start_date: 2_000, end_date: 3_000 }],
    };
    expect(
      buildDowngradeScheduleUpdate(
        withFuture,
        'price_pro',
        'price_standard',
        2_000,
        'attempt',
      ),
    ).toBeUndefined();
  });
});
