import { NextResponse } from 'next/server';
import { getAdminSession, hasAdminPermission, isSameOriginRequest } from '@/lib/adminAccess.server';
import { createServerSupabaseClient } from '@/lib/serverSupabase';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Admin access required.' }, { status: 401 });
  if (!hasAdminPermission(session, 'can_execute_payouts')) {
    return NextResponse.json({ error: 'Finance entry permission is required.' }, { status: 403 });
  }
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'A same-origin request is required.' }, { status: 403 });
  }
  const database = createServerSupabaseClient();
  if (!database) return NextResponse.json({ error: 'Server-side finance database access is not configured.' }, { status: 503 });

  let body: Record<string, unknown>;
  try {
    body = await request.json() as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'A valid refund record is required.' }, { status: 400 });
  }
  const requestId = body.requestId;
  const orderId = body.orderId;
  const amount = body.amount;
  const providerReference = typeof body.providerReference === 'string' ? body.providerReference.trim() : '';
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (typeof requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(requestId)
    || !Number.isSafeInteger(orderId) || Number(orderId) < 1) {
    return NextResponse.json({ error: 'A valid request ID and order ID are required.' }, { status: 400 });
  }
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0 || amount > 100_000_000
    || Math.round(amount * 100) !== amount * 100) {
    return NextResponse.json({ error: 'Refund amount must be positive with at most two decimal places.' }, { status: 400 });
  }
  if (providerReference.length < 1 || providerReference.length > 160) {
    return NextResponse.json({ error: 'Enter the actual payment provider refund reference.' }, { status: 400 });
  }
  if (reason.length < 1 || reason.length > 240) {
    return NextResponse.json({ error: 'Refund reason must be between 1 and 240 characters.' }, { status: 400 });
  }

  const { data, error } = await database.rpc('record_admin_order_refund', {
    p_client_request_id: requestId,
    p_order_id: Number(orderId),
    p_amount: amount,
    p_provider_reference: providerReference,
    p_reason: reason,
    p_created_by: session.email || session.role
  });
  if (error) {
    console.error('[FinanceRefund] Could not record refund:', error);
    const schemaMissing = error.code === 'PGRST202' || error.code === '42883';
    return NextResponse.json({
      error: schemaMissing
        ? 'Finance accounting is not installed yet. Apply supabase/FINANCE_ACCOUNTING_V1_MIGRATION.sql.'
        : error.message.includes('exceeds the remaining')
          ? error.message
          : error.message.includes('completed payment')
            ? error.message
            : 'Refund could not be recorded. Verify the order, provider reference, and finance migration.'
    }, { status: schemaMissing ? 503 : 400 });
  }
  return NextResponse.json({ success: true, refundId: data }, { status: 201 });
}
