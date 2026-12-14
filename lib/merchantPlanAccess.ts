import { getMerchantBillingPlan, merchantPlanHasFeature, type MerchantPlanFeature } from '@/lib/merchantBilling';
import { addKenyaCalendarDays, kenyaDateFromTimestamp } from '@/lib/merchantCloseout';

export type MerchantAccessEnrollment = {
  id: string;
  plan: string;
  status: string;
  activated_at: string | null;
  trial_days: number;
};

export type MerchantPaidSubscriptionPeriod = {
  enrollment_id: string;
  period_start: string | null;
  period_end: string | null;
};

export function isMerchantPlanCurrentlyActive(
  enrollment: MerchantAccessEnrollment,
  paidPeriods: MerchantPaidSubscriptionPeriod[],
  today: string
) {
  if (!['active', 'completed'].includes(enrollment.status) || !getMerchantBillingPlan(enrollment.plan)) {
    return false;
  }
  const activeTrial = enrollment.status === 'active'
    && Boolean(enrollment.activated_at)
    && Number.isSafeInteger(enrollment.trial_days)
    && enrollment.trial_days >= 0
    && today < addKenyaCalendarDays(kenyaDateFromTimestamp(enrollment.activated_at!), enrollment.trial_days);
  const paidSubscription = paidPeriods.some(invoice =>
    invoice.enrollment_id === enrollment.id
    && invoice.period_start !== null
    && invoice.period_end !== null
    && invoice.period_start <= today
    && invoice.period_end >= today
  );
  return activeTrial || paidSubscription;
}

export function getMerchantPlanAccessSource(enrollment: MerchantAccessEnrollment, today: string) {
  const activeTrial = enrollment.status === 'active'
    && Boolean(enrollment.activated_at)
    && Number.isSafeInteger(enrollment.trial_days)
    && enrollment.trial_days >= 0
    && today < addKenyaCalendarDays(kenyaDateFromTimestamp(enrollment.activated_at!), enrollment.trial_days);
  return activeTrial ? 'trial' : 'paid';
}

export function hasMerchantPlanFeatureAccess(planId: string, minimumPlan: 'growth' | 'multi_location' = 'growth') {
  const availablePlans = ['starter', 'growth', 'multi_location'];
  return availablePlans.indexOf(planId) >= availablePlans.indexOf(minimumPlan);
}

export function hasMerchantPlanFeature(planId: string, feature: MerchantPlanFeature) {
  return merchantPlanHasFeature(planId, feature);
}
