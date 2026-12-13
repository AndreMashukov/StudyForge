# ADR 025: Subscription plan changes

## Status

Accepted (2026-12-09).

## Context

StudyForge maps Stripe prices to paid usage limits setups. Sending an existing subscriber through Checkout can create another subscription. A downgrade also needs to preserve paid access through renewal, and portal scheduling can vary with the Stripe price pair and account configuration.

## Decision

- Stripe owns the active subscription, its change schedule, and invoices. StudyForge projects the active plan and any scheduled change into the Usage page from reconciled Stripe state. The current plan remains in effect while a change is pending.
- Use Stripe-hosted cancellation and upgrade confirmation. Use Stripe-hosted downgrade confirmation only for price pairs verified in that Stripe account and mode. Other downgrades are confirmed in StudyForge and scheduled on the existing subscription with Stripe Subscription Schedules. Learners undo scheduled changes directly from the Usage page.
- Checkout is for new subscriptions. StudyForge keeps one open Checkout session per learner and checks for a recoverable subscription before creating or reusing it. Stripe's single-subscription setting provides an extra check at Checkout.
- Subscription cancellation moves the learner to Free and ends new pay-as-you-go usage. The monthly overage job still settles usage incurred on the paid plan, including usage recorded after a reservation finishes.
- Confirmed upgrades grant the higher allowance for new usage and preserve accrued pay-as-you-go charges in their original UTC usage month. Billing ticket drafts use account facts recorded by StudyForge at ticket creation so staff can distinguish the subscription change from separate overage collection.

## Release verification

- In Stripe test mode, verify a paid downgrade, both undo paths, cancellation to Free, a successful and a declined upgrade, and Checkout after cancellation. Advance a test clock through renewal to verify the entitlement and invoice changes. Repeat payment and subscription events to check for duplicate charges or stale entitlements. [Stripe test clocks](https://docs.stripe.com/billing/testing/test-clocks/simulate-subscriptions)
- Enable Stripe Checkout's **Limit customers to one subscription** and direct existing subscribers to StudyForge's Usage page. Subscribe the billing webhook to `checkout.session.completed`, `customer.updated`, subscription lifecycle and pending-update events, schedule `created`, `updated`, `released`, `canceled`, `completed` and `aborted`, and `invoice.paid` and `invoice.payment_failed`. Confirm the webhook's event API version and check failures in Stripe Workbench and Cloud Functions logs. [Checkout settings](https://docs.stripe.com/payments/checkout/limit-subscriptions) · [Subscription webhooks](https://docs.stripe.com/billing/subscriptions/webhooks)
- For a verified hosted downgrade, set `STRIPE_HOSTED_DOWNGRADE_PRICE_PAIRS` to comma-separated `sourcePriceId:destinationPriceId` pairs. Verify that Stripe leaves the source price in place, attaches a schedule for the expected renewal date, and permits undo before adding each pair. Leave the variable unset to use StudyForge confirmation for paid downgrades. [Portal downgrade settings](https://docs.stripe.com/customer-management/configure-portal#configure-subscription-management)
- The local Functions emulator reads `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` from `functions/.secret.local`. Use the sandbox API key and the signing secret for the local webhook sender. The `STRIPE_API_KEY` and `STRIPE_WEBHOOK_SIGNING_SECRET` names in `functions/.env.example` are available for local test scripts.
