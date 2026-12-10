import React from 'react';
import { AlertTriangle, Check, Crown } from 'lucide-react';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../../../components/ui/Card';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { cn } from '../../../lib/utils';
import {
  formatCurrencyFromCents,
  hasRecoverableSubscription,
} from '@shared-types';
import { formatDateWithOptions } from '../../../utils/dateUtils';
import { formatCreditCount, formatStorageBytes } from '../utils/usagePageUtils';
import {
  usagePlanTileCurrentClassName,
  usagePlanTileMutedClassName,
  usageSectionCardClassName,
} from '../UsagePage.styles';
import { SubscriptionPlansSkeleton } from './SubscriptionPlansSkeleton';
import type { ISubscriptionPlansCardProps } from './ISubscriptionPlansCard';

export const SubscriptionPlansCard: React.FC<ISubscriptionPlansCardProps> = ({
  summary,
  plans,
  isLoading,
  isSaving,
  onSelectPlan,
  onCancelSubscription,
  onUndoChange,
  onManageBilling,
}) => {
  const subscription = summary.subscription;
  const scheduledChange = subscription?.scheduledChange;
  const hasSubscription = hasRecoverableSubscription(subscription?.status);
  const canSwitchPlans = !hasSubscription || subscription?.status === 'active';
  const canCancelSubscription =
    hasSubscription && subscription?.status !== 'incomplete';
  const hasPayAsYouGo = summary.payAsYouGo?.enabled === true;
  const currentPlanName =
    summary.usageLimitsSetupName ??
    plans.find((plan) => plan.usageLimitsSetupId === summary.usageLimitsSetupId)
      ?.name;

  return (
    <Card className={usageSectionCardClassName}>
      <CardHeader className="px-5 py-4">
        <div className="flex items-center gap-2">
          <Crown className="h-5 w-5 text-primary" aria-hidden />
          <div>
            <CardTitle className="text-lg font-semibold leading-none">
              Plans
            </CardTitle>
            <CardDescription className="text-sm">
              {currentPlanName
                ? `Current plan: ${currentPlanName}`
                : 'Compare plans and manage your subscription.'}
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4 px-5 pb-5 pt-0">
        {subscription ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            {subscription.status === 'active' &&
            subscription.currentPeriodEnd &&
            !scheduledChange ? (
              <p className="text-sm text-muted-foreground">
                Renews {formatDateWithOptions(subscription.currentPeriodEnd)}
              </p>
            ) : null}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="ml-auto"
              onClick={onManageBilling}
              disabled={isSaving}
            >
              Manage billing
            </Button>
          </div>
        ) : null}
        {scheduledChange ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 p-4">
            <div role="status" className="space-y-1">
              <p className="text-sm font-medium">
                Switching to {scheduledChange.destinationPlanName} on{' '}
                {formatDateWithOptions(scheduledChange.effectiveAt)}
              </p>
              <p className="text-sm text-muted-foreground">
                Your current plan continues until then.
              </p>
              {scheduledChange.kind === 'cancellation' ? (
                <p className="text-sm text-muted-foreground">
                  {hasPayAsYouGo
                    ? 'You can turn off pay-as-you-go below before your plan ends. '
                    : ''}
                  Any overage already incurred is billed separately.
                </p>
              ) : null}
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onUndoChange}
              disabled={isSaving}
            >
              Undo scheduled change
            </Button>
          </div>
        ) : null}
        {isLoading ? <SubscriptionPlansSkeleton /> : null}
        {!isLoading && plans.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No public plans are configured yet.
          </p>
        ) : null}
        {!isLoading && plans.length > 0 ? (
          <div className="grid gap-4 md:grid-cols-2">
            {plans.map((plan) => {
              const isCurrent =
                summary.usageLimitsSetupId === plan.usageLimitsSetupId;
              const isDowngradeToFree = plan.isFreePlan && !isCurrent;
              const priceLabel = plan.isFreePlan
                ? 'Free'
                : `${formatCurrencyFromCents(plan.monthlyPriceCents)}/mo`;
              const canSelectPlan =
                !isCurrent &&
                !plan.isFreePlan &&
                Boolean(plan.stripePriceId) &&
                canSwitchPlans;

              return (
                <div
                  key={plan.usageLimitsSetupId}
                  className={cn(
                    isCurrent
                      ? usagePlanTileCurrentClassName
                      : usagePlanTileMutedClassName,
                  )}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-base font-semibold text-foreground">
                        {plan.name}
                      </h3>
                      {plan.description ? (
                        <p className="mt-1 text-sm text-muted-foreground">
                          {plan.description}
                        </p>
                      ) : null}
                    </div>
                    {isCurrent ? (
                      <Badge variant="default">Current</Badge>
                    ) : null}
                  </div>
                  <p className="mt-4 text-2xl font-semibold text-foreground">
                    {priceLabel}
                  </p>
                  <ul className="mt-4 space-y-2 text-sm text-muted-foreground">
                    <li className="flex items-center gap-2">
                      <Check className="h-4 w-4 text-primary" aria-hidden />
                      {formatCreditCount(plan.monthlyCreditAllowance)} monthly
                      credits
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="h-4 w-4 text-primary" aria-hidden />
                      {formatStorageBytes(plan.storageLimitBytes)} storage
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="h-4 w-4 text-primary" aria-hidden />
                      {formatCreditCount(plan.dailySlideDeckLimit)} slide decks
                      per day
                    </li>
                  </ul>
                  <div className="mt-5 space-y-2">
                    {isCurrent && scheduledChange ? (
                      <p className="flex items-start gap-2 text-sm font-medium text-amber-800 dark:text-amber-300">
                        <AlertTriangle
                          className="mt-0.5 h-4 w-4 shrink-0"
                          aria-hidden
                        />
                        <span>
                          Switches to {scheduledChange.destinationPlanName} on{' '}
                          <time dateTime={scheduledChange.effectiveAt}>
                            {formatDateWithOptions(scheduledChange.effectiveAt)}
                          </time>
                        </span>
                      </p>
                    ) : null}
                    {canCancelSubscription && (plan.isFreePlan || isCurrent) ? (
                      <div className="space-y-2">
                        <Button
                          type="button"
                          variant="outline"
                          onClick={onCancelSubscription}
                          disabled={isSaving || !!scheduledChange}
                          className="w-full"
                        >
                          {isDowngradeToFree
                            ? 'Downgrade to Free'
                            : 'Cancel subscription'}
                        </Button>
                        {isDowngradeToFree && !scheduledChange && (
                          <p className="text-xs text-muted-foreground">
                            Switch to Free when your current billing period
                            ends.
                            {hasPayAsYouGo
                              ? ' Pay-as-you-go stays on until then unless you turn it off below.'
                              : ''}
                          </p>
                        )}
                      </div>
                    ) : (
                      <Button
                        type="button"
                        variant={
                          isCurrent || plan.isFreePlan ? 'outline' : 'default'
                        }
                        onClick={() =>
                          onSelectPlan(plan.usageLimitsSetupId, hasSubscription)
                        }
                        disabled={
                          isSaving || !canSelectPlan || !!scheduledChange
                        }
                        className="w-full"
                      >
                        {isCurrent
                          ? 'Current plan'
                          : plan.isFreePlan
                            ? 'Included'
                            : hasSubscription
                              ? `Change to ${plan.name}`
                              : 'Choose plan'}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
};
