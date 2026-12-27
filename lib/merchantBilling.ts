export const MERCHANT_TRIAL_DAYS = 35;
export const MERCHANT_REVIEW_INTERVAL_DAYS = 7;

export function getExpectedMerchantPilotReviews(trialDays: number) {
  return Math.floor(trialDays / MERCHANT_REVIEW_INTERVAL_DAYS);
}

export const merchantBillingPlans = [
  {
    id: 'starter',
    name: 'Starter',
    monthlyPriceKes: 2500,
    locationAllowance: '1 location',
    benefits: [
      'Digital menu and product listings',
      'Order management tools',
      'Low-stock reminders',
      'Basic sales and order reports',
      'Daily closeout and weekly operations scorecard',
      'Priority support triage while paid',
      'Approved catalog and bulk inventory CSV import',
      'Verified customer rating and complaint trend summaries',
      'Basic catalog/order service checks and merchant support status'
    ]
  },
  {
    id: 'growth',
    name: 'Growth',
    monthlyPriceKes: 5500,
    locationAllowance: '1 location',
    benefits: [
      'Everything in Starter',
      'Staff roles and access controls',
      'Owner-only staff access and role change history',
      'Supplier purchase requests and quote tracking',
      'Private supplier invoice capture and manually confirmed per-unit cost syncing with an audit trail',
      'Restock estimates from recent delivered sales and saved stock thresholds',
      '30-day cash-flow run-rate forecast from traced delivered sales and recorded expenses',
      'Opening, closing, and shift handover task checklists',
      'Aggregate customer activity and repeat-order insights',
      'Cost-aware product gross-profit reporting',
      'Recorded operating-profit estimates when every sold unit has a verified cost; unrecorded fees, taxes, and refunds are excluded',
      'Downloadable sales and gross-profit CSV reports',
      'Cost-floor markdown suggestions and minimum-margin pricing controls',
      'Consent-based campaign associations plus delivered-order counts tied to merchant offer codes; not proof of causal lift',
      'Active-delivery rider location (latest point only)',
      'Purchase-history and recency customer groups',
      'In-app event and offer messages to opted-in customers',
      'Expense tracking, shifts, stock counts, and movement tools'
    ]
  },
  {
    id: 'multi_location',
    name: 'Multi-location',
    monthlyPriceKes: 12000,
    locationAllowance: 'Up to 3 locations',
    benefits: [
      'Everything in Growth',
      'Manage up to 3 approved locations',
      'Shared owner oversight across branches',
      'Auditable stock transfers and shared price/stock proposals with explicit approval',
      'Compare delivered orders and sales across branches, with location-specific operations and forecasts',
      'Consolidated recorded cash-flow and operating-profit estimates across approved branches; incomplete product costs are withheld',
      'Consent-based product-view, scroll, and price-range insights with personalized in-app offers'
    ]
  }
] as const;

export type MerchantBillingPlanId = (typeof merchantBillingPlans)[number]['id'];
export const DEFAULT_MERCHANT_SUPPORT_MESSAGE =
  'Requests from active paid subscriptions are marked for priority triage. Response timing depends on the issue and support availability.';

export type MerchantBillingCopy = {
  supportMessage: string;
  planBenefits: Record<MerchantBillingPlanId, string[]>;
  planMonthlyPricesKes: Record<MerchantBillingPlanId, number>;
  bankTransfer: {
    bankName: string;
    accountName: string;
    accountNumber: string;
    branch: string;
    instructions: string;
  };
};

export const DEFAULT_MERCHANT_BILLING_COPY: MerchantBillingCopy = {
  supportMessage: DEFAULT_MERCHANT_SUPPORT_MESSAGE,
  planBenefits: {
    starter: [...merchantBillingPlans[0].benefits],
    growth: [...merchantBillingPlans[1].benefits],
    multi_location: [...merchantBillingPlans[2].benefits]
  },
  planMonthlyPricesKes: {
    starter: merchantBillingPlans[0].monthlyPriceKes,
    growth: merchantBillingPlans[1].monthlyPriceKes,
    multi_location: merchantBillingPlans[2].monthlyPriceKes
  },
  bankTransfer: {
    bankName: '',
    accountName: '',
    accountNumber: '',
    branch: '',
    instructions: ''
  }
};

export function normalizeMerchantBillingCopy(value: unknown): MerchantBillingCopy {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return DEFAULT_MERCHANT_BILLING_COPY;
  const record = value as Record<string, unknown>;
  const benefits = record.planBenefits && typeof record.planBenefits === 'object' && !Array.isArray(record.planBenefits)
    ? record.planBenefits as Record<string, unknown>
    : {};
  const planBenefits = Object.fromEntries(merchantBillingPlans.map(plan => {
    const saved = benefits[plan.id];
    const lines = Array.isArray(saved)
      ? saved.filter((line): line is string => typeof line === 'string').map(line => line.trim()).filter(Boolean).slice(0, 30)
      : [];
    return [plan.id, lines.length ? lines : [...plan.benefits]];
  })) as MerchantBillingCopy['planBenefits'];
  const savedPrices = record.planMonthlyPricesKes && typeof record.planMonthlyPricesKes === 'object'
    && !Array.isArray(record.planMonthlyPricesKes)
    ? record.planMonthlyPricesKes as Record<string, unknown>
    : {};
  const planMonthlyPricesKes = Object.fromEntries(merchantBillingPlans.map(plan => {
    const saved = savedPrices[plan.id];
    return [plan.id, typeof saved === 'number' && Number.isSafeInteger(saved) && saved >= 1 && saved <= 10_000_000
      ? saved
      : plan.monthlyPriceKes];
  })) as MerchantBillingCopy['planMonthlyPricesKes'];
  const savedBankTransfer = record.bankTransfer && typeof record.bankTransfer === 'object'
    && !Array.isArray(record.bankTransfer)
    ? record.bankTransfer as Record<string, unknown>
    : {};
  const bankTransfer = {
    bankName: typeof savedBankTransfer.bankName === 'string' ? savedBankTransfer.bankName.trim().slice(0, 120) : '',
    accountName: typeof savedBankTransfer.accountName === 'string' ? savedBankTransfer.accountName.trim().slice(0, 120) : '',
    accountNumber: typeof savedBankTransfer.accountNumber === 'string' ? savedBankTransfer.accountNumber.trim().slice(0, 64) : '',
    branch: typeof savedBankTransfer.branch === 'string' ? savedBankTransfer.branch.trim().slice(0, 120) : '',
    instructions: typeof savedBankTransfer.instructions === 'string' ? savedBankTransfer.instructions.trim().slice(0, 500) : ''
  };
  return {
    supportMessage: typeof record.supportMessage === 'string' && record.supportMessage.trim()
      ? record.supportMessage.trim().slice(0, 500)
      : DEFAULT_MERCHANT_SUPPORT_MESSAGE,
    planBenefits,
    planMonthlyPricesKes,
    bankTransfer
  };
}

export function isMerchantBankTransferReady(details: MerchantBillingCopy['bankTransfer']) {
  return Boolean(details.bankName.trim() && details.accountName.trim() && details.accountNumber.trim());
}

export const merchantPlanFeatures = {
  staffManagement: 'growth',
  supplierProcurement: 'growth',
  customerInsights: 'growth',
  profitAnalytics: 'growth',
  customerMarketing: 'growth',
  expenseLedger: 'growth',
  operationsToolkit: 'growth',
  riderTracking: 'growth',
  cashFlowForecast: 'growth',
  staffTaskLists: 'growth',
  multiLocation: 'multi_location'
} as const;

export type MerchantPlanFeature = keyof typeof merchantPlanFeatures;

export function getMerchantBillingPlan(planId: string) {
  return merchantBillingPlans.find(plan => plan.id === planId);
}

export function merchantPlanHasFeature(planId: string, feature: MerchantPlanFeature) {
  const requiredPlan = merchantPlanFeatures[feature];
  const planOrder = merchantBillingPlans.map(plan => plan.id);
  return planOrder.indexOf(planId as MerchantBillingPlanId) >= planOrder.indexOf(requiredPlan);
}

export function calculateMerchantMonthlyPrice(
  monthlyFeeKes: number,
  discountPercent: number
) {
  return Math.round(monthlyFeeKes * (100 - discountPercent) / 100);
}
