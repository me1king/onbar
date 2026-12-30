import { NextResponse } from 'next/server';
import { getAdminSession, hasAdminPermission } from '@/lib/adminAccess.server';
import { createServerSupabaseClient } from '@/lib/serverSupabase';
import { summarizeSplitPaymentJourney } from '@/lib/splitPaymentJourney.mjs';

export const dynamic = 'force-dynamic';

function maskPhone(value: string) {
  const digits = value.replace(/\D/g, '');
  return digits.length >= 4 ? `•••• ${digits.slice(-4)}` : 'unavailable';
}

export async function GET() {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Admin access is required.' }, { status: 401 });
  if (!hasAdminPermission(session, 'can_view_revenue')) {
    return NextResponse.json({ error: 'Revenue permission is required to view split payments.' }, { status: 403 });
  }
  const canIssueRefund = ['owner', 'admin'].includes(session.role.toLowerCase())
    || hasAdminPermission(session, 'can_execute_payouts');
  const database = createServerSupabaseClient();
  if (!database) return NextResponse.json({ error: 'Split payment reporting is not configured.' }, { status: 503 });

  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const { data: sessions, error: sessionsError, count: sessionCount } = await database.from('split_payment_sessions')
    .select('id,order_id,status,expires_at,created_at', { count: 'exact' })
    .order('created_at', { ascending: false })
    .limit(200);
  if (sessionsError) {
    console.error('[AdminSplitPayments] Could not load split sessions:', sessionsError);
    return NextResponse.json({
      error: /split_payment_sessions|schema cache|does not exist/i.test(sessionsError.message)
        ? 'Split payments are not installed. Apply supabase/SPLIT_ORDER_PAYMENTS_MIGRATION.sql.'
        : 'Split payment usage could not be loaded.'
    }, { status: 503 });
  }
  const sessionRows = sessions || [];
  const orderIds = sessionRows.map(row => Number(row.order_id));
  type OrderRow = {
    id: number;
    customer_name: string | null;
    total_price: number | string;
    status: string;
    payment_method: string | null;
    created_at: string;
  };
  type PaymentRow = {
    id: number;
    session_id: string;
    amount_ksh: number | string;
    payer_name: string;
    payer_phone_e164: string;
    status: string;
    mpesa_receipt: string | null;
    provider_reference: string | null;
    created_at: string;
  };
  let orderRows: OrderRow[] = [];
  let paymentRows: PaymentRow[] = [];
  if (orderIds.length) {
    const [ordersResult, paymentsResult] = await Promise.all([
      database.from('orders')
        .select('id,customer_name,total_price,status,payment_method,created_at')
        .in('id', orderIds),
      database.from('split_order_payments')
        .select('id,session_id,amount_ksh,payer_name,payer_phone_e164,status,mpesa_receipt,provider_reference,created_at')
        .in('session_id', sessionRows.map(row => row.id))
        .order('created_at', { ascending: true })
        .limit(2000)
    ]);
    if (ordersResult.error || paymentsResult.error) {
      const error = ordersResult.error || paymentsResult.error;
      console.error('[AdminSplitPayments] Could not load split payment details:', error);
      return NextResponse.json({
        error: error && /split_order_payments|provider_reference|schema cache|does not exist/i.test(error.message)
          ? 'Provider-ready split-payment reporting is not installed. Apply supabase/PAYHERO_SPLIT_ORDER_PAYMENTS_MIGRATION.sql.'
          : 'Split payment usage could not be loaded.'
      }, { status: 503 });
    }
    orderRows = (ordersResult.data || []) as OrderRow[];
    paymentRows = (paymentsResult.data || []) as PaymentRow[];
  }
  const refundsResult = paymentRows.length
    ? await database.from('split_payment_refunds')
      .select('id,payment_id,amount_ksh,reason,status,provider_reference,requested_by,resolved_by,created_at')
      .in('payment_id', paymentRows.map(payment => payment.id))
      .order('created_at', { ascending: false })
    : { data: [], error: null };
  if (refundsResult.error) {
    console.error('[AdminSplitPayments] Could not load refund cases:', refundsResult.error);
    return NextResponse.json({
      error: /split_payment_refunds|schema cache|does not exist/i.test(refundsResult.error.message)
        ? 'Split refund tracking is not installed. Apply supabase/SPLIT_PAYMENT_REFUNDS_MIGRATION.sql.'
        : 'Split payment refund history could not be loaded.'
    }, { status: 503 });
  }
  const metricPayments: Array<{ amount_ksh: number | string; status: string }> = [];
  let paymentMetricsTruncated = false;
  const metricsPageSize = 1_000;
  const maximumMetricPayments = 20_000;
  for (let offset = 0; offset < maximumMetricPayments; offset += metricsPageSize) {
    const { data, error } = await database.from('split_order_payments')
        .select('amount_ksh,status')
        .order('created_at', { ascending: false })
        .range(offset, offset + metricsPageSize - 1);
    if (error) {
        console.error('[AdminSplitPayments] Could not aggregate split payment totals:', error);
        return NextResponse.json({ error: 'Split payment totals could not be loaded.' }, { status: 503 });
    }
    const rows = (data || []) as Array<{ amount_ksh: number | string; status: string }>;
    metricPayments.push(...rows);
    if (rows.length < metricsPageSize) break;
    if (offset + metricsPageSize >= maximumMetricPayments) paymentMetricsTruncated = true;
  }

  const journeyEvents: Array<{
    event_name: string;
    anonymous_id: string | null;
    payload: Record<string, unknown> | null;
  }> = [];
  let journeyAnalyticsError: string | null = null;
  let journeyAnalyticsTruncated = false;
  const maximumJourneyEvents = 20_000;
  for (let offset = 0; offset < maximumJourneyEvents; offset += metricsPageSize) {
    const { data, error } = await database.from('analytics_events')
        .select('event_name,anonymous_id,payload')
        .in('event_name', [
          'SPLIT_PAYMENT_LINK_OPENED',
          'SPLIT_PAYMENT_LINK_SHARED',
          'SPLIT_PAYMENT_INVITE_CREATED',
          'SPLIT_PAYMENT_ATTEMPTED',
          'SPLIT_PAYMENT_ATTEMPT_FAILED',
          'SPLIT_PAYMENT_PAGE_VIEWED',
          'SPLIT_PAYMENT_PRODUCT_BROWSED',
          'SPLIT_PAYMENT_CATEGORY_BROWSED'
        ])
        .gte('created_at', since)
        .order('created_at', { ascending: false })
        .range(offset, offset + metricsPageSize - 1);
    if (error) {
        console.error('[AdminSplitPayments] Could not load split journey analytics:', error);
        journeyAnalyticsError = 'Consent-based link opens and product browsing could not be loaded.';
        break;
    }
    const rows = (data || []) as typeof journeyEvents;
    journeyEvents.push(...rows);
    if (rows.length < metricsPageSize) break;
    if (offset + metricsPageSize >= maximumJourneyEvents) journeyAnalyticsTruncated = true;
  }

  const journeySummary = summarizeSplitPaymentJourney(journeyEvents);
  const paidMetricPayments = metricPayments.filter(payment => payment.status === 'paid');
  const paymentMetrics = {
    sharedOrders: sessionCount ?? sessionRows.length,
    ...journeySummary.metrics,
    contributionCount: metricPayments.length,
    paidContributions: paidMetricPayments.length,
    confirmedKsh: paidMetricPayments.reduce((sum, payment) => sum + Number(payment.amount_ksh || 0), 0),
    failedContributions: metricPayments.filter(payment => payment.status === 'failed').length,
    pendingContributions: metricPayments.filter(payment => ['initializing', 'pending', 'unknown'].includes(payment.status)).length,
    analyticsError: journeyAnalyticsError
  };

  const orderById = new Map(orderRows.map(order => [Number(order.id), order]));
  const paymentsBySession = new Map<string, PaymentRow[]>();
  type RefundRow = {
    id: string;
    payment_id: number;
    amount_ksh: number;
    reason: string;
    status: 'requested' | 'issued' | 'declined';
    provider_reference: string | null;
    requested_by: string;
    resolved_by: string | null;
    created_at: string;
  };
  const refundRows: RefundRow[] = refundsResult.data || [];
  const refundsByPayment = new Map<string, RefundRow[]>();
  for (const refund of refundRows) {
    const refunds = refundsByPayment.get(String(refund.payment_id)) || [];
    refunds.push(refund);
    refundsByPayment.set(String(refund.payment_id), refunds);
  }
  for (const payment of paymentRows) {
    const contributions = paymentsBySession.get(payment.session_id) || [];
    contributions.push(payment);
    paymentsBySession.set(payment.session_id, contributions);
  }
  return NextResponse.json({
    sessions: sessionRows.map(splitSession => {
      const order = orderById.get(Number(splitSession.order_id));
      const payments = paymentsBySession.get(splitSession.id) || [];
      return {
        orderId: Number(splitSession.order_id),
        customerName: order?.customer_name || 'Unknown',
        orderStatus: order?.status || 'unknown',
        provider: order?.payment_method || 'unknown',
        orderTotalKsh: Number(order?.total_price || 0),
        sessionStatus: splitSession.status === 'active' && Date.parse(splitSession.expires_at) <= Date.now()
          ? 'expired_pending_review'
          : splitSession.status,
        createdAt: splitSession.created_at,
        journey: (() => {
          const journey = journeySummary.bySession[splitSession.id];
          return {
            linkOpens: journey?.linkOpens || 0,
            shareActions: journey?.shareActions || 0,
            attemptedVisitors: journey?.attemptedVisitors || 0,
            productBrowsers: journey?.productBrowsers || 0,
            failedStarts: journey?.failedStarts || 0,
            invites: journey?.invites || []
          };
        })(),
        contributors: payments.map(payment => ({
          id: Number(payment.id),
          name: payment.payer_name,
          phone: maskPhone(payment.payer_phone_e164),
          amountKsh: Number(payment.amount_ksh),
          status: payment.status,
          receipt: payment.status === 'paid' ? payment.provider_reference || payment.mpesa_receipt : null,
          createdAt: payment.created_at,
          refunds: (refundsByPayment.get(String(payment.id)) || []).map(refund => ({
            id: refund.id,
            amountKsh: Number(refund.amount_ksh),
            reason: refund.reason,
            status: refund.status,
            providerReference: refund.provider_reference,
            requestedBy: refund.requested_by,
            resolvedBy: refund.resolved_by,
            createdAt: refund.created_at
          }))
        }))
      };
    }),
    metrics: paymentMetrics,
    journeyAnalyticsTruncated,
    truncated: sessionRows.length === 200
      || (sessionCount ?? 0) > sessionRows.length
      || paymentRows.length === 2000
      || paymentMetricsTruncated
      || journeyAnalyticsTruncated,
    canIssueRefund
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}
