import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function getClients() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const publicKey = (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )?.trim();
  if (!url || !serviceKey || !publicKey) return null;
  const options = { auth: { autoRefreshToken: false, persistSession: false } };
  return {
    auth: createClient(url, publicKey, options),
    database: createClient(url, serviceKey, options)
  };
}

export async function GET(request: Request) {
  const clients = getClients();
  if (!clients) {
    return NextResponse.json({ error: 'Merchant settlement history is not configured.' }, { status: 503 });
  }
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return NextResponse.json({ error: 'Sign in to view merchant settlement history.' }, { status: 401 });

  const { data: authData, error: authError } = await clients.auth.auth.getUser(token);
  const user = authData.user;
  const email = user?.email && (user.email_confirmed_at || user.confirmed_at)
    ? user.email.trim().toLowerCase()
    : '';
  if (authError || !user || !email) {
    return NextResponse.json({ error: 'A verified merchant owner account is required.' }, { status: 401 });
  }

  const applicationId = new URL(request.url).searchParams.get('applicationId') || '';
  if (!isUuid(applicationId)) {
    return NextResponse.json({ error: 'Choose a valid approved business location.' }, { status: 400 });
  }

  try {
    const { data: linkedApplication, error: linkedError } = await clients.database
      .from('merchant_applications')
      .select('id')
      .eq('id', applicationId)
      .eq('account_user_id', user.id)
      .eq('status', 'approved')
      .maybeSingle();
    if (linkedError) throw linkedError;
    let application = linkedApplication;
    if (!application) {
      const { data, error } = await clients.database.from('merchant_applications')
        .select('id')
        .eq('id', applicationId)
        .eq('email', email)
        .eq('status', 'approved')
        .maybeSingle();
      if (error) throw error;
      application = data;
    }
    if (!application) {
      return NextResponse.json({ error: 'That approved business is not linked to your owner account.' }, { status: 403 });
    }

    const { data: batches, error: batchError } = await clients.database
      .from('merchant_settlement_batches')
      .select('id,statement_request_id,gross_sales_ksh,commission_ksh,allocated_refunds_ksh,allocated_gateway_fees_ksh,adjustment_ksh,net_amount_ksh,status,created_at,approved_at,paid_at,payment_reference,review_note')
      .eq('application_id', application.id)
      .order('created_at', { ascending: false })
      .limit(100);
    if (batchError) throw batchError;
    const batchRows = batches || [];
    const batchIds = batchRows.map(batch => batch.id);
    const [{ data: orderLines, error: orderError }, { data: attempts, error: attemptsError }] = await Promise.all([
      batchIds.length
        ? clients.database.from('merchant_settlement_orders')
          .select('batch_id,order_id,gross_sales_ksh')
          .in('batch_id', batchIds)
        : Promise.resolve({ data: [], error: null }),
      batchIds.length
        ? clients.database.from('merchant_settlement_attempts')
          .select('id,batch_id,attempt_number,status,started_at,completed_at,external_reference,failure_reason')
          .in('batch_id', batchIds)
          .order('attempt_number', { ascending: true })
        : Promise.resolve({ data: [], error: null })
    ]);
    if (orderError) throw orderError;
    if (attemptsError) throw attemptsError;

    const ordersByBatch = new Map<string, Array<{ orderId: number; grossSalesKsh: number }>>();
    for (const line of orderLines || []) {
      const rows = ordersByBatch.get(line.batch_id) || [];
      rows.push({ orderId: Number(line.order_id), grossSalesKsh: Number(line.gross_sales_ksh) });
      ordersByBatch.set(line.batch_id, rows);
    }
    const attemptsByBatch = new Map<string, Array<NonNullable<typeof attempts>[number]>>();
    for (const attempt of attempts || []) {
      const rows = attemptsByBatch.get(attempt.batch_id) || [];
      rows.push(attempt);
      attemptsByBatch.set(attempt.batch_id, rows);
    }

    return NextResponse.json({
      settlements: batchRows.map(batch => ({
        id: batch.id,
        grossSalesKsh: Number(batch.gross_sales_ksh),
        commissionKsh: Number(batch.commission_ksh),
        allocatedRefundsKsh: Number(batch.allocated_refunds_ksh),
        allocatedGatewayFeesKsh: Number(batch.allocated_gateway_fees_ksh),
        adjustmentKsh: Number(batch.adjustment_ksh),
        netAmountKsh: Number(batch.net_amount_ksh),
        status: batch.status,
        createdAt: batch.created_at,
        approvedAt: batch.approved_at,
        paidAt: batch.paid_at,
        paymentReference: batch.payment_reference,
        reviewNote: batch.review_note,
        orders: ordersByBatch.get(batch.id) || [],
        attempts: (attemptsByBatch.get(batch.id) || []).map(attempt => ({
          attemptNumber: attempt.attempt_number,
          status: attempt.status,
          startedAt: attempt.started_at,
          completedAt: attempt.completed_at,
          externalReference: attempt.status === 'paid' ? attempt.external_reference : null,
          failureReason: attempt.failure_reason
        }))
      })),
      transferMode: 'manual',
      notice: 'Finance records external transfers after settlement. OnlineBar does not initiate merchant transfers.'
    }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
  } catch (error) {
    const databaseError = error as { code?: string; message?: string };
    console.error('[MerchantSettlements] Could not load merchant history:', error);
    if (['42P01', 'PGRST202', 'PGRST205'].includes(databaseError.code || '')
      || /merchant_settlement|schema cache/i.test(databaseError.message || '')) {
      return NextResponse.json({
        error: 'Merchant settlement history is not installed yet. Apply supabase/MERCHANT_SETTLEMENT_LEDGER_MIGRATION.sql.'
      }, { status: 503 });
    }
    return NextResponse.json({ error: 'Merchant settlement history could not be loaded.' }, { status: 503 });
  }
}
