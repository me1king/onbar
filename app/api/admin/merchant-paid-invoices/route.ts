import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { getAdminSession, hasAdminPermission } from '@/lib/adminAccess.server';
import { getMerchantBillingPlan } from '@/lib/merchantBilling';
import { todayInKenya } from '@/lib/merchantCloseout';

export const dynamic = 'force-dynamic';

type PaidInvoiceView = {
  id: string;
  invoiceNumber: string;
  invoiceType: string;
  amountKes: number;
  periodStart: string | null;
  periodEnd: string | null;
  paymentMethod: string | null;
  paymentReferenceSuffix: string | null;
  paidAt: string;
  enrollmentId: string | null;
  plan: string | null;
  currentPaidPeriod: boolean;
  merchantCode: string | null;
  businessName: string;
};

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
  const today = todayInKenya();
  const invoices: PaidInvoiceView[] = [];
  const paidMerchantIds = new Set<string>();
  const currentlyCoveredMerchantIds = new Set<string>();
  let invoiceCount = 0;
  let totalPaidKes = 0;

  for (let offset = 0; ; offset += 500) {
    const { data, error } = await database.from('merchant_pilot_invoices')
      .select(`
        id, invoice_number, invoice_type, amount_kes, period_start, period_end,
        payment_reference, payment_method, paid_at,
        enrollment:merchant_pilot_enrollments!inner(
          id,plan,status,
          application:merchant_applications!inner(id,merchant_code,business_name)
        )
      `)
      .eq('status', 'paid')
      .eq('invoice_type', 'subscription')
      .not('period_start', 'is', null)
      .not('period_end', 'is', null)
      .order('paid_at', { ascending: false })
      .order('id', { ascending: false })
      .range(offset, offset + 499);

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

    const rows = data || [];
    for (const invoice of rows) {
      invoiceCount += 1;
      const amountKes = Number(invoice.amount_kes);
      totalPaidKes += amountKes;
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
      if (application?.id) {
        paidMerchantIds.add(application.id);
        if (currentPaidPeriod) currentlyCoveredMerchantIds.add(application.id);
      }

      if (invoices.length < 2000) {
        invoices.push({
          id: invoice.id,
          invoiceNumber: invoice.invoice_number,
          invoiceType: invoice.invoice_type,
          amountKes,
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
        });
      }
    }
    if (rows.length < 500) break;
  }

  return NextResponse.json({
    invoices,
    invoiceCount,
    totalPaidKes,
    paidMerchantCount: paidMerchantIds.size,
    currentlyCoveredCount: currentlyCoveredMerchantIds.size,
    registerTruncated: invoiceCount > invoices.length
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}
