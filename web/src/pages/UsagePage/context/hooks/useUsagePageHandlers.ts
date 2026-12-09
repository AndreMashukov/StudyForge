import { useState } from 'react';
import type {
  ICreateBillingPortalSessionRequest,
  IDowngradeQuote,
} from '@shared-types';
import {
  useCreateBillingCheckoutSessionMutation,
  useCreateBillingPortalSessionMutation,
  useUpdatePayAsYouGoSettingsMutation,
} from '../../../../store/api/Billing/billingApi';
import type { IUsagePageHandlers } from '../../types/IUsagePageHandlers';
import type { IUsagePageData } from '../../types/IUsagePageContext';
import {
  MONTHLY_CAP_ERROR_MESSAGE,
  monthlyCapDollarsToCents,
  parseMonthlyCapDollars,
} from '../../utils/usagePageUtils';

function getBillingErrorMessage(error: unknown): string {
  if (
    typeof error === 'object' &&
    error !== null &&
    'data' in error &&
    typeof error.data === 'object' &&
    error.data !== null &&
    'message' in error.data &&
    typeof error.data.message === 'string'
  ) {
    return error.data.message;
  }

  if (error instanceof Error) {
    return error.message;
  }

  return 'Billing action failed. Please try again.';
}

export function useUsagePageHandlers(
  refetchUsage: IUsagePageData['refetch'],
): IUsagePageHandlers {
  const [billingError, setBillingError] = useState<string | null>(null);
  const [downgradeQuote, setDowngradeQuote] = useState<IDowngradeQuote | null>(
    null,
  );
  const [isRedirectingToBilling, setIsRedirectingToBilling] = useState(false);
  const [createCheckout, checkoutState] =
    useCreateBillingCheckoutSessionMutation();
  const [createPortal, portalState] = useCreateBillingPortalSessionMutation();
  const [updatePayAsYouGo, updateState] = useUpdatePayAsYouGoSettingsMutation();

  const isSaving =
    checkoutState.isLoading ||
    portalState.isLoading ||
    updateState.isLoading ||
    isRedirectingToBilling;

  const clearBillingError = () => {
    setBillingError(null);
  };

  const redirectToBilling = (url: string) => {
    setIsRedirectingToBilling(true);
    window.addEventListener(
      'pageshow',
      () => setIsRedirectingToBilling(false),
      { once: true },
    );
    window.location.assign(url);
  };

  const handleSetupBilling = async (usageLimitsSetupId: string) => {
    clearBillingError();
    try {
      const result = await createCheckout({
        origin: window.location.origin,
        usageLimitsSetupId,
      }).unwrap();
      redirectToBilling(result.checkoutUrl);
    } catch (error) {
      setIsRedirectingToBilling(false);
      setBillingError(getBillingErrorMessage(error));
    }
  };

  const requestBillingAction = async (
    action: Omit<ICreateBillingPortalSessionRequest, 'origin'>,
  ) => {
    clearBillingError();
    try {
      const result = await createPortal({
        ...action,
        origin: window.location.origin,
      }).unwrap();
      if (result.portalUrl) {
        redirectToBilling(result.portalUrl);
      } else if (result.downgradeQuote) {
        setDowngradeQuote(result.downgradeQuote);
      } else if (result.subscriptionUpdated) {
        setDowngradeQuote(null);
        await refetchUsage();
      } else {
        throw new Error(
          'Unable to open subscription management. Please try again.',
        );
      }
    } catch (error) {
      setIsRedirectingToBilling(false);
      setBillingError(getBillingErrorMessage(error));
    }
  };

  const handleConfirmDowngrade = async () => {
    if (!downgradeQuote) return;
    const {
      usageLimitsSetupId,
      sourceUsageLimitsSetupId,
      effectiveAt,
      monthlyPriceCents,
    } = downgradeQuote;
    await requestBillingAction({
      action: 'change_plan',
      usageLimitsSetupId,
      downgradeConfirmation: {
        sourceUsageLimitsSetupId,
        effectiveAt,
        monthlyPriceCents,
      },
    });
  };

  const persistPayAsYouGoSettings = async (
    monthlyCapDollars: string,
    enabled: boolean,
  ) => {
    const parsed = parseMonthlyCapDollars(monthlyCapDollars);
    if (parsed === null) {
      setBillingError(MONTHLY_CAP_ERROR_MESSAGE);
      return;
    }

    clearBillingError();
    try {
      await updatePayAsYouGo({
        enabled,
        monthlyCapCents: monthlyCapDollarsToCents(parsed),
      }).unwrap();
    } catch (error) {
      setBillingError(getBillingErrorMessage(error));
    }
  };

  const handleEnablePayAsYouGo = async (monthlyCapDollars: string) => {
    await persistPayAsYouGoSettings(monthlyCapDollars, true);
  };

  const handleDisablePayAsYouGo = async (monthlyCapDollars: string) => {
    await persistPayAsYouGoSettings(monthlyCapDollars, false);
  };

  const handleUpdateMonthlyCap = async (
    monthlyCapDollars: string,
    enabled: boolean,
  ) => {
    await persistPayAsYouGoSettings(monthlyCapDollars, enabled);
  };

  return {
    isSaving,
    billingError,
    clearBillingError,
    downgradeQuote,
    handleSelectPlan: (usageLimitsSetupId, hasSubscription) =>
      hasSubscription
        ? requestBillingAction({ action: 'change_plan', usageLimitsSetupId })
        : handleSetupBilling(usageLimitsSetupId),
    handleCancelSubscription: () => requestBillingAction({ action: 'cancel' }),
    handleUndoSubscriptionChange: () =>
      requestBillingAction({ action: 'undo_change' }),
    handleConfirmDowngrade,
    handleCloseDowngrade: () => {
      setDowngradeQuote(null);
      clearBillingError();
    },
    handleManageBilling: () => requestBillingAction({ action: 'manage' }),
    handleEnablePayAsYouGo,
    handleDisablePayAsYouGo,
    handleUpdateMonthlyCap,
  };
}
