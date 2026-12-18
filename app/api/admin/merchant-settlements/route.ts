import { NextResponse } from 'next/server';
import { getAdminSession, hasAdminPermission, isSameOriginRequest } from '@/lib/adminAccess.server';
import { createServerSupabaseClient } from '@/lib/serverSupabase';

export const dynamic = 'force-dynamic';

type DbError = { code?: string; message?: string };

function isUuid(value: unknown): value is string {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function isMoney(value: unknown, allowNegative = false) {
  return typeof value === 'number'
    && Number.isFinite(value)
    && Math.abs(value) <= 100_000_000
    && (allowNegative || value >= 0)
    && Math.abs(value * 100 - Math.round(value * 100)) < 1e-7;
}

async function getAccess() {
  const session = await getAdminSession();
  if (!session) return { response: NextResponse.json({ error: 'Admin access required.' }, { status: 401 }) };
  if (!hasAdminPermission(session, 'can_execute_payouts')) {
    return { response: NextResponse.json({ error: 'Payout permission is required.' }, { status: 403 }) };
  }
  const actor = session.email?.trim().toLowerCase();
  if (!actor) {
    return { response: NextResponse.json({ error: 'A named admin email is required for settlement audit records.' }, { status: 403 }) };
  }
  const database = createServerSupabaseClient();
  if (!database) {
    return { response: NextResponse.json({ error: 'Server-side payout database access is not configured.' }, { status: 503 }) };
  }
  return { database, actor };
}

function unavailable(error: DbError) {
  console.error('[MerchantSettlements] Request failed:', error);
  if (error.code === '42703' || error.code === 'PGRST204') {
    return NextResponse.json({
      error: 'The Supabase settlement schema is incomplete or out of date. Re-run supabase/MERCHANT_SETTLEMENT_LEDGER_MIGRATION.sql after the payout-destination migration, then refresh this page. If it still fails, confirm the migration was run on the Supabase project used by this deployment.'
    }, { status: 503 });
  }
  if (error.code === '42501') {
    return NextResponse.json({
      error: 'Supabase denied access to the settlement tables. Check that the server uses this project’s service-role key; do not expose that key in the browser.'
    }, { status: 503 });
  }
  if (['42P01', 'PGRST202', 'PGRST205'].includes(error.code || '')) {
    return NextResponse.json({
      error: 'Supabase cannot find the merchant settlement tables or functions. Run supabase/MERCHANT_SETTLEMENT_LEDGER_MIGRATION.sql in the SQL Editor for the project used by this deployment, after its merchant operations, account-link, and payout-destination migrations. Then refresh the page.'
    }, { status: 503 });
  }
  if (/schema cache/i.test(error.message || '')) {
    return NextResponse.json({
      error: 'Supabase’s API schema cache is stale. In the Supabase SQL Editor, run NOTIFY pgrst, \'reload schema\'; then refresh this page.'
    }, { status: 503 });
  }
  const message = error.message || '';
  if (/cannot be included in more than one settlement|only an approved settlement|cannot approve their own|cannot initiate its payout|different payout reviewer|must be independently verified|payout destination changed|cannot be reviewed|confirmed failed attempt|active payout attempt/i.test(message)) {
    return NextResponse.json({ error: message }, { status: 409 });
  }
  if (/required|valid|positive|within the supported|must be payment-verified|must exactly match|over-allocated|positive item value/i.test(message)) {
    return NextResponse.json({ error: message }, { status: 400 });
  }
  return NextResponse.json({ error: 'The merchant settlement could not be saved. Refresh the queue and try again.' }, { status: 503 });
}

export async function GET() {
  const access = await getAccess();
  if ('response' in access) return access.response;

  const [
    { data: batches, error: batchError },
    { data: requests, error: requestsError }
  ] = await Promise.all([
    access.database.from('merchant_settlement_batches')
      .select('id,application_id,statement_request_id,destination_id,destination_last_four,gross_sales_ksh,commission_ksh,allocated_refunds_ksh,allocated_gateway_fees_ksh,adjustment_ksh,net_amount_ksh,basis_note,status,created_by,created_at,approved_by,approved_at,review_note,paid_by,paid_at,payment_reference')
      .order('created_at', { ascending: false })
      .limit(500),
    access.database.from('merchant_application_events')
      .select('id,application_id,actor,details,created_at')
      .eq('event_type', 'payment_statement_requested')
      .order('created_at', { ascending: true })
      .limit(500)
  ]);
  if (batchError) return unavailable(batchError);
  if (requestsError) return unavailable(requestsError);

  const batchRows = batches || [];
  const batchIds = batchRows.map(row => row.id);
  const requestRows = requests || [];
  const applicationIds = [...new Set([
    ...batchRows.map(row => row.application_id),
    ...requestRows.map(row => row.application_id)
  ])];
  const usedRequestIds = new Set(batchRows.map(row => Number(row.statement_request_id)));
  const [
    { data: applications, error: applicationsError },
    { data: destinations, error: destinationsError },
    { data: orderLines, error: orderLinesError },
    { data: attempts, error: attemptsError }
  ] = await Promise.all([
    applicationIds.length
      ? access.database.from('merchant_applications').select('id,business_name,trading_name').in('id', applicationIds)
      : Promise.resolve({ data: [], error: null }),
    applicationIds.length
      ? access.database.from('merchant_payout_destinations')
        .select('id,application_id,method,account_last_four,status')
        .in('application_id', applicationIds)
      : Promise.resolve({ data: [], error: null }),
    batchIds.length
      ? access.database.from('merchant_settlement_orders')
        .select('batch_id,order_id,gross_sales_ksh')
        .in('batch_id', batchIds)
      : Promise.resolve({ data: [], error: null }),
    batchIds.length
      ? access.database.from('merchant_settlement_attempts')
        .select('id,batch_id,attempt_number,provider,status,started_by,started_at,completed_by,completed_at,external_reference,failure_reason')
        .in('batch_id', batchIds)
        .order('attempt_number', { ascending: true })
      : Promise.resolve({ data: [], error: null })
  ]);
  const queryError = applicationsError || destinationsError || orderLinesError || attemptsError;
  if (queryError) return unavailable(queryError);

  const applicationById = new Map((applications || []).map(application => [application.id, application]));
  const destinationById = new Map((destinations || []).map(destination => [destination.id, destination]));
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
    batches: batchRows.map(batch => ({
      ...batch,
      application: applicationById.get(batch.application_id) || null,
      destination: destinationById.get(batch.destination_id) || null,
      orders: ordersByBatch.get(batch.id) || [],
      attempts: attemptsByBatch.get(batch.id) || []
    })),
    requests: requestRows
      .filter(request => !usedRequestIds.has(Number(request.id)))
      .map(request => {
        const application = applicationById.get(request.application_id);
        const destination = (destinations || []).find(item => item.application_id === request.application_id);
        const orderIds = Array.isArray(request.details?.order_ids)
          ? request.details.order_ids.map(Number).filter(Number.isSafeInteger)
          : [];
        return {
          id: request.id,
          applicationId: request.application_id,
          businessName: application?.trading_name || application?.business_name || 'Merchant business',
          orderIds,
          recordedItemValueKsh: Number(request.details?.recorded_item_value_kes) || 0,
          requestedAt: request.created_at,
          destination: destination
            ? {
              method: destination.method,
              accountLastFour: destination.account_last_four,
              status: destination.status
            }
            : null
        };
      }),
    provider: 'manual'
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'A same-origin request is required.' }, { status: 403 });
  }
  const access = await getAccess();
  if ('response' in access) return access.response;

  let body: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 16_384) {
      return NextResponse.json({ error: 'The settlement request is too large.' }, { status: 413 });
    }
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return NextResponse.json({ error: 'A valid settlement action is required.' }, { status: 400 });
    }
    body = value as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'A valid settlement action is required.' }, { status: 400 });
  }

  let data: unknown;
  if (body.action === 'create') {
    if (!isUuid(body.applicationId)
      || !Number.isSafeInteger(body.statementRequestId)
      || !Array.isArray(body.orderIds)
      || body.orderIds.length < 1
      || body.orderIds.length > 100
      || body.orderIds.some(id => !Number.isSafeInteger(id) || Number(id) < 1)
      || !isMoney(body.commissionKsh)
      || !isMoney(body.allocatedRefundsKsh)
      || !isMoney(body.allocatedGatewayFeesKsh)
      || !isMoney(body.adjustmentKsh, true)
      || typeof body.basisNote !== 'string'
      || body.basisNote.trim().length < 5
      || body.basisNote.trim().length > 1000) {
      return NextResponse.json({ error: 'Enter the statement, eligible orders, KSh deductions, adjustment, and settlement evidence note.' }, { status: 400 });
    }
    const result = await access.database.rpc('create_merchant_settlement_batch', {
      p_application_id: body.applicationId,
      p_statement_request_id: body.statementRequestId,
      p_order_ids: body.orderIds,
      p_commission_ksh: body.commissionKsh,
      p_allocated_refunds_ksh: body.allocatedRefundsKsh,
      p_allocated_gateway_fees_ksh: body.allocatedGatewayFeesKsh,
      p_adjustment_ksh: body.adjustmentKsh,
      p_basis_note: body.basisNote.trim(),
      p_actor: access.actor
    });
    data = result.data;
    if (result.error) return unavailable(result.error);
  } else if (body.action === 'review') {
    if (!isUuid(body.batchId)
      || !['approved', 'rejected'].includes(String(body.decision))
      || typeof body.note !== 'string'
      || body.note.trim().length < 5
      || body.note.trim().length > 1000) {
      return NextResponse.json({ error: 'Choose a decision and add a review note of 5–1,000 characters.' }, { status: 400 });
    }
    const result = await access.database.rpc('review_merchant_settlement_batch', {
      p_batch_id: body.batchId,
      p_decision: body.decision,
      p_note: body.note.trim(),
      p_actor: access.actor
    });
    data = result.data;
    if (result.error) return unavailable(result.error);
  } else if (body.action === 'start_attempt') {
    if (!isUuid(body.batchId)) return NextResponse.json({ error: 'Choose a valid settlement.' }, { status: 400 });
    const result = await access.database.rpc('begin_merchant_settlement_attempt', {
      p_batch_id: body.batchId,
      p_actor: access.actor
    });
    data = result.data;
    if (result.error) return unavailable(result.error);
  } else if (body.action === 'complete_attempt') {
    if (!isUuid(body.batchId)
      || !['paid', 'failed'].includes(String(body.result))
      || (body.result === 'paid' && (typeof body.externalReference !== 'string'
        || body.externalReference.trim().length < 1
        || body.externalReference.trim().length > 160))
      || (body.result === 'failed' && (typeof body.note !== 'string'
        || body.note.trim().length < 5
        || body.note.trim().length > 1000))) {
      return NextResponse.json({ error: 'Record a valid payment reference or a failure reason.' }, { status: 400 });
    }
    const result = await access.database.rpc('complete_merchant_settlement_attempt', {
      p_batch_id: body.batchId,
      p_result: body.result,
      p_external_reference: body.result === 'paid' ? String(body.externalReference).trim() : null,
      p_note: body.result === 'failed' ? String(body.note).trim() : null,
      p_actor: access.actor
    });
    data = result.data;
    if (result.error) return unavailable(result.error);
  } else {
    return NextResponse.json({ error: 'Choose a supported settlement action.' }, { status: 400 });
  }

  return NextResponse.json({ settlement: data }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}
