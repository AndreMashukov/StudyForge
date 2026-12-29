import type Stripe from 'stripe';

const CONFIGURATION_KEY = 'studyforge_portal_v1';
export const DOWNGRADE_OPERATION_KEY = 'studyforge_downgrade';

interface IPortalPlanChange {
  kind: 'upgrade' | 'downgrade';
  price: Stripe.Price;
}

export function stripeObjectId(
  value: string | { id: string } | null | undefined,
): string | undefined {
  return typeof value === 'string' ? value : value?.id;
}

export function isHostedDowngradeVerified(
  sourcePriceId: string,
  targetPriceId: string,
): boolean {
  return (process.env.STRIPE_HOSTED_DOWNGRADE_PRICE_PAIRS ?? '')
    .split(',')
    .some((pair) => pair.trim() === `${sourcePriceId}:${targetPriceId}`);
}

export async function getManagedPortalConfiguration(
  stripe: Stripe,
  change?: IPortalPlanChange,
): Promise<string> {
  const key = change ? `${change.kind}:${change.price.id}` : 'manage';
  const targetProduct = stripeObjectId(change?.price.product);
  const downgrade = change?.kind === 'downgrade';
  const proration = downgrade ? 'none' : 'always_invoice';

  for await (const configuration of stripe.billingPortal.configurations.list({
    active: true,
    limit: 100,
  })) {
    if (configuration.metadata[CONFIGURATION_KEY] !== key) continue;

    const { features } = change
      ? await stripe.billingPortal.configurations.retrieve(configuration.id, {
          expand: ['features.subscription_update.products'],
        })
      : configuration;
    const cancellation = features.subscription_cancel;
    const update = features.subscription_update;
    const target = update.products?.[0];
    const conditions = update.schedule_at_period_end?.conditions ?? [];
    if (
      !cancellation.enabled ||
      cancellation.mode !== 'at_period_end' ||
      update.enabled !== Boolean(change) ||
      (change &&
        (target?.product !== targetProduct ||
          target.prices.length !== 1 ||
          target.prices[0] !== change.price.id ||
          update.products?.length !== 1 ||
          update.proration_behavior !== proration ||
          update.default_allowed_updates.length !== 1 ||
          update.default_allowed_updates[0] !== 'price' ||
          (downgrade
            ? !conditions.some(
                (condition) => condition.type === 'decreasing_item_amount',
              )
            : conditions.length !== 0)))
    ) {
      throw new Error(
        `Stripe portal configuration ${configuration.id} does not match StudyForge billing policy.`,
      );
    }
    return configuration.id;
  }

  const configuration = await stripe.billingPortal.configurations.create(
    {
      name: `StudyForge ${key}`,
      metadata: { [CONFIGURATION_KEY]: key },
      features: {
        customer_update: {
          enabled: true,
          allowed_updates: ['address', 'name', 'tax_id'],
        },
        invoice_history: { enabled: true },
        payment_method_update: { enabled: true },
        subscription_cancel: {
          enabled: true,
          mode: 'at_period_end',
          proration_behavior: 'none',
        },
        subscription_update:
          change && targetProduct
            ? {
                enabled: true,
                default_allowed_updates: ['price'],
                billing_cycle_anchor: 'unchanged',
                proration_behavior: proration,
                products: [
                  { product: targetProduct, prices: [change.price.id] },
                ],
                ...(downgrade
                  ? {
                      schedule_at_period_end: {
                        conditions: [{ type: 'decreasing_item_amount' }],
                      },
                    }
                  : {}),
              }
            : { enabled: false },
      },
    },
    { idempotencyKey: `${CONFIGURATION_KEY}:${key}` },
  );
  return configuration.id;
}

interface ISubscriptionCancellation
  extends Pick<
    Stripe.Subscription,
    'status' | 'cancel_at' | 'cancel_at_period_end'
  > {
  items: { data: Pick<Stripe.SubscriptionItem, 'current_period_end'>[] };
}

type StripeSchedulePhases = Pick<
  Stripe.SubscriptionSchedule,
  'status' | 'current_phase' | 'phases'
>;

export function scheduledCancellationAt(
  subscription: ISubscriptionCancellation,
): number | undefined {
  if (
    subscription.status === 'canceled' ||
    subscription.status === 'incomplete_expired'
  )
    return undefined;
  return (
    subscription.cancel_at ??
    (subscription.cancel_at_period_end
      ? subscription.items.data[0]?.current_period_end
      : undefined)
  );
}

export function futureSchedulePhase(
  schedule: StripeSchedulePhases | undefined,
): Stripe.SubscriptionSchedule.Phase | undefined {
  if (schedule?.status !== 'active' || !schedule.current_phase)
    return undefined;
  const transitionAt = schedule.current_phase.end_date;
  return schedule.phases.find((phase) => phase.start_date >= transitionAt);
}

export function isStudyForgeDowngradeSchedule(
  schedule: Stripe.SubscriptionSchedule | undefined,
): schedule is Stripe.SubscriptionSchedule {
  if (schedule?.status !== 'active' || schedule.end_behavior !== 'release')
    return false;
  if (schedule.metadata?.[DOWNGRADE_OPERATION_KEY]) return true;

  const [source, target] = schedule.phases;
  if (
    schedule.phases.length !== 2 ||
    source.items.length !== 1 ||
    target.items.length !== 1
  )
    return false;
  const sourcePriceId = stripeObjectId(source.items[0].price);
  const targetPriceId = stripeObjectId(target.items[0].price);
  return Boolean(
    sourcePriceId &&
      targetPriceId &&
      isHostedDowngradeVerified(sourcePriceId, targetPriceId),
  );
}

type StripePhase = Stripe.SubscriptionSchedule.Phase;
type StripePhaseUpdate = Stripe.SubscriptionScheduleUpdateParams.Phase;

function copyDiscount(
  discount: StripePhase['discounts'][number],
): Stripe.SubscriptionScheduleUpdateParams.Phase.Discount {
  const id = stripeObjectId(discount.discount);
  if (id) return { discount: id };
  const promotionCode = stripeObjectId(discount.promotion_code);
  return promotionCode
    ? { promotion_code: promotionCode }
    : { coupon: stripeObjectId(discount.coupon) };
}

function copyBillingThresholds(
  thresholds: StripePhase['billing_thresholds'],
): StripePhaseUpdate['billing_thresholds'] {
  return thresholds
    ? {
        amount_gte: thresholds.amount_gte ?? undefined,
        reset_billing_cycle_anchor:
          thresholds.reset_billing_cycle_anchor ?? undefined,
      }
    : undefined;
}

function copyStripePhase(phase: StripePhase): StripePhaseUpdate {
  const taxLiability = phase.automatic_tax?.liability;
  const invoice = phase.invoice_settings;
  return {
    start_date: phase.start_date,
    end_date: phase.end_date,
    application_fee_percent: phase.application_fee_percent ?? undefined,
    automatic_tax: phase.automatic_tax
      ? {
          enabled: phase.automatic_tax.enabled,
          liability: taxLiability
            ? {
                type: taxLiability.type,
                account: stripeObjectId(taxLiability.account),
              }
            : undefined,
        }
      : undefined,
    billing_cycle_anchor: phase.billing_cycle_anchor ?? undefined,
    billing_thresholds: copyBillingThresholds(phase.billing_thresholds),
    collection_method: phase.collection_method ?? undefined,
    currency: phase.currency,
    default_payment_method: stripeObjectId(phase.default_payment_method),
    default_tax_rates: phase.default_tax_rates?.map((rate) => rate.id),
    description: phase.description ?? undefined,
    discounts: phase.discounts.length ? phase.discounts.map(copyDiscount) : '',
    invoice_settings: invoice
      ? {
          account_tax_ids: invoice.account_tax_ids?.map((taxId) =>
            typeof taxId === 'string' ? taxId : taxId.id,
          ),
          custom_fields: invoice.custom_fields ?? undefined,
          days_until_due: invoice.days_until_due ?? undefined,
          description: invoice.description ?? undefined,
          footer: invoice.footer ?? undefined,
          issuer: invoice.issuer
            ? {
                type: invoice.issuer.type,
                account: stripeObjectId(invoice.issuer.account),
              }
            : undefined,
        }
      : undefined,
    items: phase.items.map((item) => ({
      price: stripeObjectId(item.price),
      quantity: item.quantity,
      discounts: item.discounts.map(copyDiscount),
      metadata: item.metadata ?? undefined,
      tax_rates: item.tax_rates?.map((rate) => rate.id),
      billing_thresholds: item.billing_thresholds
        ? { usage_gte: item.billing_thresholds.usage_gte ?? undefined }
        : undefined,
    })),
    add_invoice_items: phase.add_invoice_items.map((item) => ({
      price: stripeObjectId(item.price),
      quantity: item.quantity ?? undefined,
      discountable: item.discountable ?? undefined,
      discounts: item.discounts.map(copyDiscount),
      tax_rates: item.tax_rates?.map((rate) => rate.id),
      metadata: item.metadata ?? undefined,
      period: item.period,
    })),
    metadata: phase.metadata ?? undefined,
    on_behalf_of: stripeObjectId(phase.on_behalf_of),
    proration_behavior: phase.proration_behavior,
    transfer_data: phase.transfer_data
      ? {
          destination:
            typeof phase.transfer_data.destination === 'string'
              ? phase.transfer_data.destination
              : phase.transfer_data.destination.id,
          amount_percent: phase.transfer_data.amount_percent ?? undefined,
        }
      : undefined,
    trial: phase.trial,
    trial_end: phase.trial_end ?? undefined,
  };
}

export function buildDowngradeScheduleUpdate(
  schedule: StripeSchedulePhases,
  sourcePriceId: string,
  targetPriceId: string,
  effectiveAt: number,
  operationId: string,
): Stripe.SubscriptionScheduleUpdateParams | undefined {
  const phase = schedule.phases.find(
    (item) => item.start_date === schedule.current_phase?.start_date,
  );
  const activeItem = phase?.items[0];
  if (
    schedule.status !== 'active' ||
    !phase ||
    !activeItem ||
    phase.items.length !== 1 ||
    stripeObjectId(activeItem.price) !== sourcePriceId ||
    phase.end_date !== effectiveAt ||
    futureSchedulePhase(schedule)
  )
    return undefined;

  const current = copyStripePhase(phase);
  const next: StripePhaseUpdate = {
    ...current,
    start_date: effectiveAt,
    end_date: undefined,
    duration: { interval: 'month', interval_count: 1 },
    add_invoice_items: undefined,
    trial: undefined,
    trial_end: undefined,
    items: current.items.map((item) => ({ ...item, price: targetPriceId })),
    proration_behavior: 'none',
  };

  return {
    end_behavior: 'release',
    proration_behavior: 'none',
    phases: [current, next],
    metadata: { [DOWNGRADE_OPERATION_KEY]: operationId },
  };
}
