import { NextResponse } from 'next/server';
import { getAdminSession, hasAdminPermission, isSameOriginRequest } from '@/lib/adminAccess.server';
import { createServerSupabaseClient } from '@/lib/serverSupabase';

export const dynamic = 'force-dynamic';

function actorLabel(session: NonNullable<Awaited<ReturnType<typeof getAdminSession>>>) {
  return typeof session.email === 'string' && session.email.trim()
    ? session.email.trim()
    : session.role;
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  }
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Admin access is required.' }, { status: 401 });
  if (!hasAdminPermission(session, 'can_view_revenue')) {
    return NextResponse.json({ error: 'Revenue permission is required to manage refund records.' }, { status: 403 });
  }

  const database = createServerSupabaseClient();
  if (!database) return NextResponse.json({ error: 'Split payment reporting is not configured.' }, { status: 503 });

  let body: unknown;
  try {
    body = await request.json() as unknown;
  } catch {
    return NextResponse.json({ error: 'A valid refund action is required.' }, { status: 400 });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'A valid refund action is required.' }, { status: 400 });
  }

  const input = body as Record<string, unknown>;
  try {
    if (input.action === 'request') {
      const paymentId = Number(input.paymentId);
      const amountKsh = Number(input.amountKsh);
      const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
      if (!Number.isSafeInteger(paymentId) || paymentId <= 0
          || !Number.isSafeInteger(amountKsh) || amountKsh <= 0
          || reason.length < 5 || reason.length > 500) {
        return NextResponse.json({ error: 'Choose a valid contribution, whole-KSh amount, and reason.' }, { status: 400 });
      }
      const { data: refundId, error } = await database.rpc('create_split_payment_refund', {
        p_payment_id: paymentId,
        p_amount_ksh: amountKsh,
        p_reason: reason,
        p_requested_by: actorLabel(session)
      });
      if (error) throw error;
      return NextResponse.json({ refundId }, { status: 201 });
    }

    if (input.action === 'resolve') {
      const refundId = typeof input.refundId === 'string' ? input.refundId : '';
      const status = input.status;
      const providerReference = typeof input.providerReference === 'string'
        ? input.providerReference.trim()
        : '';
      if (!/^[0-9a-f-]{36}$/i.test(refundId)
          || (status !== 'issued' && status !== 'declined')
          || (status === 'issued' && (providerReference.length < 3 || providerReference.length > 160))
          || (status === 'declined' && providerReference)) {
        return NextResponse.json({ error: 'Choose a valid refund decision and provider reference.' }, { status: 400 });
      }
      if (status === 'issued'
          && !['owner', 'admin'].includes(session.role.toLowerCase())
          && !hasAdminPermission(session, 'can_execute_payouts')) {
        return NextResponse.json({ error: 'Payout permission is required to record an issued refund.' }, { status: 403 });
      }
      const { data: resolved, error } = await database.rpc('resolve_split_payment_refund', {
        p_refund_id: refundId,
        p_status: status,
        p_provider_reference: providerReference || null,
        p_resolved_by: actorLabel(session)
      });
      if (error) throw error;
      if (resolved !== true) {
        return NextResponse.json({ error: 'Refund case was not found or was already resolved differently.' }, { status: 409 });
      }
      return NextResponse.json({ resolved: true });
    }

    return NextResponse.json({ error: 'Choose a supported refund action.' }, { status: 400 });
  } catch (error) {
    console.error('[AdminSplitPaymentRefunds] Could not update refund case:', error);
    const message = error instanceof Error ? error.message : '';
    if (/split_payment_refunds|create_split_payment_refund|resolve_split_payment_refund|schema cache|does not exist/i.test(message)) {
      return NextResponse.json({
        error: 'Refund tracking is not installed. Apply supabase/SPLIT_PAYMENT_REFUNDS_MIGRATION.sql.'
      }, { status: 503 });
    }
    if (/refund exceeds|only verified split-payment/i.test(message)) {
      return NextResponse.json({ error: message }, { status: 409 });
    }
    return NextResponse.json({ error: 'Refund case could not be saved.' }, { status: 503 });
  }
}
