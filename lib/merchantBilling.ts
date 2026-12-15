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
      'Priority support triage while paid (no response-time guarantee)'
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
      'Restock estimates from recent delivered sales and saved stock thresholds',
      'Aggregate customer activity and repeat-order insights',
      'Cost-aware product gross-profit reporting',
      'Downloadable sales and gross-profit CSV reports',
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
      'Compare delivered orders and sales across branches',
      'Consent-based product-view, scroll, and price-range insights with personalized in-app offers'
    ]
  }
] as const;

export type MerchantBillingPlanId = (typeof merchantBillingPlans)[number]['id'];
export const merchantPlanFeatures = {
  staffManagement: 'growth',
  supplierProcurement: 'growth',
  customerInsights: 'growth',
  profitAnalytics: 'growth',
  customerMarketing: 'growth',
  expenseLedger: 'growth',
  operationsToolkit: 'growth',
  riderTracking: 'growth',
  advancedProductInsights: 'multi_location',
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
