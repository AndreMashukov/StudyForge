import type { IDowngradeQuote } from '@shared-types';

export interface IUsagePageHandlers {
  isSaving: boolean;
  billingError: string | null;
  clearBillingError: () => void;
  downgradeQuote: IDowngradeQuote | null;
  handleSelectPlan: (
    usageLimitsSetupId: string,
    hasSubscription: boolean,
  ) => Promise<void>;
  handleCancelSubscription: () => Promise<void>;
  handleUndoSubscriptionChange: () => Promise<void>;
  handleConfirmDowngrade: () => Promise<void>;
  handleCloseDowngrade: () => void;
  handleManageBilling: () => Promise<void>;
  handleEnablePayAsYouGo: (monthlyCapDollars: string) => Promise<void>;
  handleDisablePayAsYouGo: (monthlyCapDollars: string) => Promise<void>;
  handleUpdateMonthlyCap: (monthlyCapDollars: string, enabled: boolean) => Promise<void>;
}
