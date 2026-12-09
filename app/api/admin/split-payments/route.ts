import { NextResponse } from 'next/server';
import { getAdminSession } from '@/lib/adminAccess.server';
import { createServerSupabaseClient } from '@/lib/serverSupabase';

export const dynamic = 'force-dynamic';

function maskPhone(value: string) {
  const digits = value.replace(/\D/g, '');
  return digits.length >= 4 ? `•••• ${digits.slice(-4)}` : 'unavailable';
}

export async function GET() {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Admin access is required.' }, { status: 401 });
  const database = createServerSupabaseClient();
  if (!database) return NextResponse.json({ error: 'Split payment reporting is not configured.' }, { status: 503 });

  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const { data: sessions, error: sessionsError } = await database.from('split_payment_sessions')
    .select('id,order_id,status,expires_at,created_at')
    .gte('created_at', since)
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
  if (!orderIds.length) return NextResponse.json({ sessions: [], truncated: false }, {
    headers: { 'Cache-Control': 'private, no-store, max-age=0' }
  });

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
  const orderById = new Map((ordersResult.data || []).map(order => [Number(order.id), order]));
  const paymentsBySession = new Map<string, NonNullable<typeof paymentsResult.data>>();
  for (const payment of paymentsResult.data || []) {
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
        contributors: payments.map(payment => ({
          name: payment.payer_name,
          phone: maskPhone(payment.payer_phone_e164),
          amountKsh: Number(payment.amount_ksh),
          status: payment.status,
          receipt: payment.status === 'paid' ? payment.provider_reference || payment.mpesa_receipt : null,
          createdAt: payment.created_at
        }))
      };
    }),
    truncated: sessionRows.length === 200 || (paymentsResult.data || []).length === 2000
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}
