import type { SupabaseClient } from '@supabase/supabase-js';
import { getMerchantBillingPlan, type MerchantBillingPlanId } from '@/lib/merchantBilling';
import { hasMerchantPlanFeatureAccess, isMerchantPlanCurrentlyActive, type MerchantAccessEnrollment, type MerchantPaidSubscriptionPeriod } from '@/lib/merchantPlanAccess';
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
  return {
    planId: (plan?.id || 'starter') as MerchantBillingPlanId,
    planName: plan?.name || 'Starter',
    marketingToolsEnabled: Boolean(plan && hasMerchantPlanFeatureAccess(plan.id)),
    accessActive: Boolean(enrollment),
    accessSource: !enrollment ? 'starter' : enrollment.status === 'active' ? 'trial' : 'paid'
  };
}
