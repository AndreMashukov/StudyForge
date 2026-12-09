import React, { useEffect, useState } from 'react';
import {
  DEFAULT_PAYG_MONTHLY_CAP_CENTS,
  formatCurrencyFromCents,
} from '@shared-types';
import { Gauge } from 'lucide-react';
import { Page } from '../../../components/Page';
import { Spinner } from '../../../components/ui/Spinner';
import { Card, CardContent } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../components/ui/Dialog';
import { formatDateWithOptions } from '../../../utils/dateUtils';
import { useUsagePageContext } from '../context/hooks/useUsagePageContext';
import { UsageCard } from '../UsageCard';
import { StorageUsageCard } from '../StorageUsageCard';
import { DailySlideDeckUsageCard } from '../DailySlideDeckUsageCard';
import { PlanCard } from '../PlanCard';
import { PayAsYouGoCard } from '../PayAsYouGoCard';
import { SubscriptionPlansCard } from '../SubscriptionPlansCard';

function defaultCapDollars(summaryCapCents?: number): string {
  const cents = summaryCapCents ?? DEFAULT_PAYG_MONTHLY_CAP_CENTS;
  return String(cents / 100);
}

export const UsagePageContainer: React.FC = () => {
  const { usage, handlers } = useUsagePageContext();
  const [monthlyCapDollars, setMonthlyCapDollars] = useState('20');
  const [hasEditedCap, setHasEditedCap] = useState(false);

  useEffect(() => {
    if (!hasEditedCap && usage.data?.payAsYouGo?.monthlyCapCents) {
      setMonthlyCapDollars(
        defaultCapDollars(usage.data.payAsYouGo.monthlyCapCents),
      );
    }
  }, [hasEditedCap, usage.data?.payAsYouGo?.monthlyCapCents]);

  if (usage.isLoading) {
    return (
      <Page showSidebar={true}>
        <div className="flex flex-1 items-center justify-center py-12">
          <Spinner size="lg" variant="muted" />
        </div>
      </Page>
    );
  }

  if (usage.isError) {
    return (
      <Page showSidebar={true}>
        <div className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
          <header className="flex items-center gap-3">
            <Gauge className="h-6 w-6 text-primary" aria-hidden />
            <div>
              <h1 className="text-2xl font-bold text-foreground">Usage</h1>
              <p className="text-sm text-muted-foreground">
                Track your monthly credit consumption and plan details.
              </p>
            </div>
          </header>
          <Card className="shadow-none border-destructive/50">
            <CardContent className="px-5 py-6">
              <p className="text-sm text-destructive" role="alert">
                Unable to load usage data. Please try again in a moment.
              </p>
            </CardContent>
          </Card>
        </div>
      </Page>
    );
  }

  if (!usage.data) {
    return (
      <Page showSidebar={true}>
        <div className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
          <header className="flex items-center gap-3">
            <Gauge className="h-6 w-6 text-primary" aria-hidden />
            <div>
              <h1 className="text-2xl font-bold text-foreground">Usage</h1>
              <p className="text-sm text-muted-foreground">
                Track your monthly credit consumption and plan details.
              </p>
            </div>
          </header>
          <Card className="shadow-none border-border/50">
            <CardContent className="px-5 py-6">
              <p className="text-sm text-muted-foreground">
                No usage data is available yet.
              </p>
            </CardContent>
          </Card>
        </div>
      </Page>
    );
  }

  const downgrade = handlers.downgradeQuote;
  return (
    <Page showSidebar={true}>
      <div className="mx-auto max-w-6xl space-y-5 px-4 py-8 sm:px-6">
        <header className="flex items-start gap-3 pb-1">
          <Gauge className="mt-0.5 h-6 w-6 shrink-0 text-primary" aria-hidden />
          <div className="space-y-1">
            <h1 className="text-2xl font-bold text-foreground">Usage</h1>
            <p className="text-sm text-muted-foreground">
              Track your monthly credit consumption, billing, and plan details.
            </p>
          </div>
        </header>
        <UsageCard summary={usage.data} />
        {usage.data.storage ? (
          <StorageUsageCard storage={usage.data.storage} />
        ) : null}
        {usage.data.dailySlideDecks ? (
          <DailySlideDeckUsageCard
            dailySlideDecks={usage.data.dailySlideDecks}
          />
        ) : null}
        <SubscriptionPlansCard
          summary={usage.data}
          plans={usage.plans}
          isLoading={usage.arePlansLoading}
          isSaving={handlers.isSaving}
          onSelectPlan={(usageLimitsSetupId, hasSubscription) => {
            void handlers.handleSelectPlan(usageLimitsSetupId, hasSubscription);
          }}
          onCancelSubscription={() => void handlers.handleCancelSubscription()}
          onUndoChange={() => void handlers.handleUndoSubscriptionChange()}
          onManageBilling={() => {
            void handlers.handleManageBilling();
          }}
        />
        {usage.isPlansError ? (
          <p className="rounded-lg border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            Unable to load subscription plans.
          </p>
        ) : null}
        {handlers.billingError && !downgrade ? (
          <p
            role="alert"
            className="rounded-lg border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive"
          >
            {handlers.billingError}
          </p>
        ) : null}
        <PayAsYouGoCard
          summary={usage.data}
          monthlyCapDollars={monthlyCapDollars}
          isSaving={handlers.isSaving}
          onMonthlyCapChange={(value) => {
            setHasEditedCap(true);
            handlers.clearBillingError();
            setMonthlyCapDollars(value);
          }}
          onSaveMonthlyCap={() => {
            void handlers.handleUpdateMonthlyCap(
              monthlyCapDollars,
              usage.data?.payAsYouGo?.enabled ?? false,
            );
          }}
          onEnablePayAsYouGo={() =>
            handlers.handleEnablePayAsYouGo(monthlyCapDollars)
          }
          onDisablePayAsYouGo={() =>
            handlers.handleDisablePayAsYouGo(monthlyCapDollars)
          }
          onManageBilling={() => {
            void handlers.handleManageBilling();
          }}
        />
        <PlanCard summary={usage.data} />
      </div>
      <Dialog
        open={!!downgrade}
        onOpenChange={(open) => {
          if (!open && !handlers.isSaving) handlers.handleCloseDowngrade();
        }}
      >
        {downgrade ? (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                Switch to {downgrade.destinationPlanName}?
              </DialogTitle>
              <DialogDescription>
                Keep your current plan until{' '}
                {formatDateWithOptions(downgrade.effectiveAt)}.{' '}
                {downgrade.destinationPlanName} then starts at{' '}
                {formatCurrencyFromCents(downgrade.monthlyPriceCents)} per
                month.
              </DialogDescription>
            </DialogHeader>
            {handlers.billingError ? (
              <p role="alert" className="text-sm text-destructive">
                {handlers.billingError}
              </p>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={handlers.handleCloseDowngrade}
                disabled={handlers.isSaving}
              >
                Keep current plan
              </Button>
              <Button
                type="button"
                onClick={() => void handlers.handleConfirmDowngrade()}
                disabled={handlers.isSaving}
              >
                Schedule downgrade
              </Button>
            </DialogFooter>
          </DialogContent>
        ) : null}
      </Dialog>
      {handlers.isSaving ? (
        <div
          className="fixed inset-0 z-[1300] flex flex-col items-center justify-center gap-3 bg-background/80 backdrop-blur-sm"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          <Spinner size="lg" variant="muted" />
          <p className="text-sm font-medium text-muted-foreground">Working</p>
        </div>
      ) : null}
    </Page>
  );
};
