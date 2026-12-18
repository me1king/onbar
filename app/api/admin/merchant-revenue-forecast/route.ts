import { NextResponse } from 'next/server';
import { getAdminSession, hasAdminPermission } from '@/lib/adminAccess.server';
import { createServerSupabaseClient } from '@/lib/serverSupabase';
import {
  merchantBillingPlans,
  calculateMerchantMonthlyPrice,
  normalizeMerchantBillingCopy
} from '@/lib/merchantBilling';
import { todayInKenya } from '@/lib/merchantCloseout';

export const dynamic = 'force-dynamic';

function isMissingBillingSchema(error: { code?: string; message?: string }) {
  return ['42P01', 'PGRST202', 'PGRST205'].includes(error.code || '')
    || /merchant_pilot_(enrollments|invoices)|schema cache/i.test(error.message || '');
}

function unavailable(error: { code?: string; message?: string }) {
  console.error('[MerchantRevenueForecast] Billing data could not be loaded:', error);
  return NextResponse.json({
    error: isMissingBillingSchema(error)
      ? 'Merchant billing data is not installed. Apply the merchant pilot billing and subscription migrations.'
      : 'Merchant recurring revenue data could not be loaded. Refresh and try again.'
  }, { status: 503, headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}

export async function GET() {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Admin access required.' }, { status: 401 });
  if (!hasAdminPermission(session, 'can_view_revenue')) {
    return NextResponse.json({ error: 'Revenue reporting permission is required.' }, { status: 403 });
  }

  const database = createServerSupabaseClient();
  if (!database) {
    return NextResponse.json({ error: 'Server-side merchant billing access is not configured.' }, { status: 503 });
  }

  try {
    const { data: billingConfig, error: billingConfigError } = await database.from('settings')
      .select('value')
      .eq('key', 'merchant_billing_config')
      .maybeSingle();
    if (billingConfigError) return unavailable(billingConfigError);
    const planMonthlyPricesKes = normalizeMerchantBillingCopy(billingConfig?.value).planMonthlyPricesKes;

    const activeEnrollments: Array<{
      id: string;
      application_id: string;
      plan: string;
      monthly_fee_kes: number;
      monthly_discount_percent: number;
      activated_at: string | null;
    }> = [];
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await database.from('merchant_pilot_enrollments')
        .select('id,application_id,plan,monthly_fee_kes,monthly_discount_percent,activated_at')
        .eq('status', 'active')
        .order('activated_at', { ascending: true })
        .range(offset, offset + 499);
      if (error) return unavailable(error);
      const rows = data || [];
      activeEnrollments.push(...rows);
      if (rows.length < 500) break;
    }

    const applicationIds = [...new Set(activeEnrollments.map(enrollment => enrollment.application_id))];
    const approvedApplicationIds = new Set<string>();
    for (let offset = 0; offset < applicationIds.length; offset += 500) {
      const { data, error } = await database.from('merchant_applications')
        .select('id')
        .eq('status', 'approved')
        .in('id', applicationIds.slice(offset, offset + 500));
      if (error) return unavailable(error);
      for (const application of data || []) approvedApplicationIds.add(application.id);
    }

    const eligibleEnrollments = activeEnrollments.filter(enrollment =>
      approvedApplicationIds.has(enrollment.application_id)
    );
    const eligibleEnrollmentIds = new Set(eligibleEnrollments.map(enrollment => enrollment.id));
    const planBreakdown = Object.fromEntries(merchantBillingPlans.map(plan => [plan.id, {
      planId: plan.id,
      planName: plan.name,
      activeMerchants: 0,
      contractedMrrKes: 0,
      listPriceKes: planMonthlyPricesKes[plan.id]
    }]));
    let activeContractedMrrKes = 0;
    for (const enrollment of eligibleEnrollments) {
      const plan = planBreakdown[enrollment.plan];
      if (!plan) continue;
      const mrr = calculateMerchantMonthlyPrice(
        Number(enrollment.monthly_fee_kes),
        Number(enrollment.monthly_discount_percent)
      );
      plan.activeMerchants += 1;
      plan.contractedMrrKes += mrr;
      activeContractedMrrKes += mrr;
    }

    const today = todayInKenya();
    const paidPeriodInvoiceTotals = new Map<string, number>();
    const paidEnrollmentIds = new Set<string>();
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    let collectedLast30DaysKes = 0;
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await database.from('merchant_pilot_invoices')
        .select('amount_kes')
        .eq('status', 'paid')
        .eq('invoice_type', 'subscription')
        .gte('paid_at', thirtyDaysAgo)
        .lte('paid_at', new Date().toISOString())
        .order('paid_at', { ascending: false })
        .range(offset, offset + 499);
      if (error) return unavailable(error);
      const rows = data || [];
      for (const invoice of rows) {
        const amount = Number(invoice.amount_kes);
        if (Number.isFinite(amount) && amount >= 0) collectedLast30DaysKes += amount;
      }
      if (rows.length < 500) break;
    }

    for (let offset = 0; ; offset += 500) {
      const { data, error } = await database.from('merchant_pilot_invoices')
        .select('amount_kes,enrollment_id')
        .eq('status', 'paid')
        .eq('invoice_type', 'subscription')
        .lte('period_start', today)
        .gte('period_end', today)
        .range(offset, offset + 499);
      if (error) return unavailable(error);
      const rows = data || [];
      for (const invoice of rows) {
        const amount = Number(invoice.amount_kes);
        if (invoice.enrollment_id && eligibleEnrollmentIds.has(invoice.enrollment_id)
          && Number.isFinite(amount) && amount >= 0) {
          paidEnrollmentIds.add(invoice.enrollment_id);
          paidPeriodInvoiceTotals.set(
            invoice.enrollment_id,
            (paidPeriodInvoiceTotals.get(invoice.enrollment_id) || 0) + amount
          );
        }
      }
      if (rows.length < 500) break;
    }

    const currentPaidPeriodMrrKes = [...paidPeriodInvoiceTotals.values()]
      .reduce((sum, amount) => sum + amount, 0);
    return NextResponse.json({
      asOf: today,
      currency: 'KES',
      activeMerchantCount: eligibleEnrollments.length,
      activeContractedMrrKes,
      currentlyPaidPeriodMrrKes: currentPaidPeriodMrrKes,
      currentlyPaidMerchantCount: paidEnrollmentIds.size,
      collectedLast30DaysKes,
      planBreakdown: Object.values(planBreakdown),
      planOptions: merchantBillingPlans.map(plan => ({
        id: plan.id,
        name: plan.name,
        monthlyPriceKes: planMonthlyPricesKes[plan.id]
      })),
      definitions: {
        activeContractedMrr: 'Monthly fees from active enrollments at their recorded price and discount, for approved businesses.',
        currentlyPaidPeriodMrr: 'Paid subscription invoice value covering today, limited to active enrollments at approved businesses.',
        collectedLast30Days: 'Cash recorded on paid subscription invoices during the last 30 days; not a run-rate measure.'
      }
    }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
  } catch (error) {
    return unavailable(error as { code?: string; message?: string });
  }
}
