import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { getAdminSession, hasAdminPermission } from '@/lib/adminAccess.server';
import { getMerchantBillingPlan } from '@/lib/merchantBilling';
import { todayInKenya } from '@/lib/merchantCloseout';

export const dynamic = 'force-dynamic';

export async function GET() {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Admin access required.' }, { status: 401 });
  if (!hasAdminPermission(session, 'can_view_revenue')) {
    return NextResponse.json({ error: 'Revenue reporting access is required.' }, { status: 403 });
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceKey) {
    return NextResponse.json({ error: 'Merchant payment reporting is not configured.' }, { status: 503 });
  }

  const database = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  const { data, error } = await database.from('merchant_pilot_invoices')
    .select(`
      id, invoice_number, invoice_type, amount_kes, period_start, period_end,
      payment_reference, payment_method, paid_at,
      enrollment:merchant_pilot_enrollments!inner(
        id,plan,status,
        application:merchant_applications!inner(merchant_code,business_name)
      )
    `)
    .eq('status', 'paid')
    .eq('invoice_type', 'subscription')
    .not('period_start', 'is', null)
    .not('period_end', 'is', null)
    .order('paid_at', { ascending: false })
    .limit(2000);

  if (error) {
    const missingSchema = ['42P01', 'PGRST202', 'PGRST205'].includes(error.code || '')
      || /merchant_pilot_invoices|merchant_pilot_enrollments|schema cache|does not exist/i.test(error.message);
    if (!missingSchema) console.error('[MerchantPaidInvoices] Could not load paid invoices:', error);
    return NextResponse.json({
      error: missingSchema
        ? 'Merchant billing is not installed. Apply MERCHANT_PILOT_BILLING_MIGRATION.sql and the merchant subscription migrations.'
        : 'Paid merchant invoices could not be loaded.'
    }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }

  const today = todayInKenya();
  const invoices = (data || []).map((invoice) => {
    const enrollment = Array.isArray(invoice.enrollment) ? invoice.enrollment[0] : invoice.enrollment;
    const application = enrollment && (Array.isArray(enrollment.application)
      ? enrollment.application[0]
      : enrollment.application);
    const plan = enrollment?.plan || null;
    const currentPaidPeriod = invoice.period_start !== null
      && invoice.period_end !== null
      && invoice.period_start <= today
      && invoice.period_end >= today
      && ['active', 'completed'].includes(enrollment?.status || '')
      && Boolean(plan && getMerchantBillingPlan(plan));
    return {
      id: invoice.id,
      invoiceNumber: invoice.invoice_number,
      invoiceType: invoice.invoice_type,
      amountKes: Number(invoice.amount_kes),
      periodStart: invoice.period_start,
      periodEnd: invoice.period_end,
      paymentMethod: invoice.payment_method,
      paymentReferenceSuffix: typeof invoice.payment_reference === 'string'
        ? invoice.payment_reference.slice(-4)
        : null,
      paidAt: invoice.paid_at,
      enrollmentId: enrollment?.id || null,
      plan,
      currentPaidPeriod,
      merchantCode: application?.merchant_code || null,
      businessName: application?.business_name || 'Unknown merchant'
    };
  });

  return NextResponse.json({
    invoices,
    totalPaidKes: invoices.reduce((total, invoice) => total + invoice.amountKes, 0),
    invoiceCount: invoices.length,
    currentlyCoveredCount: new Set(invoices
      .filter(invoice => invoice.currentPaidPeriod && invoice.enrollmentId)
      .map(invoice => invoice.enrollmentId)).size
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}
