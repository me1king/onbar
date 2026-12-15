import type { SupabaseClient } from '@supabase/supabase-js';
import { getMerchantBillingPlan, type MerchantBillingPlanId } from '@/lib/merchantBilling';
import { getMerchantPlanAccessSource, hasMerchantPlanFeature, isMerchantPlanCurrentlyActive, type MerchantAccessEnrollment, type MerchantPaidSubscriptionPeriod } from '@/lib/merchantPlanAccess';
import { todayInKenya } from '@/lib/merchantCloseout';

export async function getMerchantPlanAccess(database: SupabaseClient, applicationId: string) {
  const { data: enrollments, error: enrollmentError } = await database
    .from('merchant_pilot_enrollments')
    .select('id,plan,status,activated_at,trial_days')
    .eq('application_id', applicationId)
    .order('created_at', { ascending: false });
  if (enrollmentError) throw enrollmentError;

  const rows = (enrollments || []) as MerchantAccessEnrollment[];
  const enrollmentIds = rows.map(row => row.id);
  const invoicesResult = enrollmentIds.length
    ? await database.from('merchant_pilot_invoices')
      .select('enrollment_id,period_start,period_end,status')
      .in('enrollment_id', enrollmentIds)
      .eq('invoice_type', 'subscription')
      .eq('status', 'paid')
    : { data: [], error: null };
  if (invoicesResult.error) throw invoicesResult.error;

  const today = todayInKenya();
  const paidPeriods = (invoicesResult.data || []) as MerchantPaidSubscriptionPeriod[];
  const enrollment = rows.find(row => isMerchantPlanCurrentlyActive(row, paidPeriods, today));
  const plan = enrollment ? getMerchantBillingPlan(enrollment.plan) : undefined;
  const accessActive = Boolean(enrollment);
  const features = {
    staffManagement: accessActive && hasMerchantPlanFeature(plan?.id || 'starter', 'staffManagement'),
    supplierProcurement: accessActive && hasMerchantPlanFeature(plan?.id || 'starter', 'supplierProcurement'),
    customerInsights: accessActive && hasMerchantPlanFeature(plan?.id || 'starter', 'customerInsights'),
    profitAnalytics: accessActive && hasMerchantPlanFeature(plan?.id || 'starter', 'profitAnalytics'),
    customerMarketing: accessActive && hasMerchantPlanFeature(plan?.id || 'starter', 'customerMarketing'),
    expenseLedger: accessActive && hasMerchantPlanFeature(plan?.id || 'starter', 'expenseLedger'),
    operationsToolkit: accessActive && hasMerchantPlanFeature(plan?.id || 'starter', 'operationsToolkit'),
    riderTracking: accessActive && hasMerchantPlanFeature(plan?.id || 'starter', 'riderTracking'),
    cashFlowForecast: accessActive && hasMerchantPlanFeature(plan?.id || 'starter', 'cashFlowForecast'),
    staffTaskLists: accessActive && hasMerchantPlanFeature(plan?.id || 'starter', 'staffTaskLists'),
    advancedProductInsights: accessActive && hasMerchantPlanFeature(plan?.id || 'starter', 'advancedProductInsights'),
    multiLocation: accessActive && hasMerchantPlanFeature(plan?.id || 'starter', 'multiLocation')
  };
  return {
    planId: (plan?.id || 'starter') as MerchantBillingPlanId,
    planName: plan?.name || 'Starter',
    marketingToolsEnabled: features.customerMarketing,
    accessActive,
    accessSource: !enrollment ? 'starter' : getMerchantPlanAccessSource(enrollment, today),
    features
  };
}
