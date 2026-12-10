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
      'Daily closeout and weekly operations scorecard'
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
      'Supplier purchase requests and quote tracking',
      'Aggregate customer activity and repeat-order insights',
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
      'Shared owner oversight across branches'
    ]
  }
] as const;

export type MerchantBillingPlanId = (typeof merchantBillingPlans)[number]['id'];
export const merchantPlanFeatures = {
  staffManagement: 'growth',
  supplierProcurement: 'growth',
  customerInsights: 'growth',
  customerMarketing: 'growth',
  expenseLedger: 'growth',
  operationsToolkit: 'growth',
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
