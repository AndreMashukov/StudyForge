export interface ISupportConfirmedUpgrade {
  from_plan: string;
  to_plan: string;
  effective_at: string;
  pre_upgrade_overage_credits: number;
  pre_upgrade_overage_cents: number;
}

export interface ISupportBillingPeriod {
  period_key: string;
  included_allowance: number | null;
  included_credits_used: number;
  included_credits_remaining: number | null;
  overage_credits: number;
  accrued_cents: number;
  collected_cents: number;
  collection_status: 'none' | 'outstanding' | 'in_progress' | 'collected';
  upgrade: ISupportConfirmedUpgrade | null;
}

export interface ISupportBillingEvidence {
  v: 1;
  status: 'available' | 'unavailable';
  as_of: string;
  current_period_key: string;
  periods: ISupportBillingPeriod[];
}
