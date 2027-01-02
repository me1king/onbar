import { NextResponse } from 'next/server';
import { getAdminSession, hasAdminPermission, isSameOriginRequest } from '@/lib/adminAccess.server';
import { createServerSupabaseClient } from '@/lib/serverSupabase';
import { alertAssignedRider } from '@/lib/riderOrderAlerts.server';
import { sendCustomerDeliveryAlert } from '@/lib/customerDeliveryAlerts.server';

export const dynamic = 'force-dynamic';

type ResolveBody = {
  action?: unknown;
  attemptId?: unknown;
  orderId?: unknown;
  scheduledAt?: unknown;
  riderPhone?: unknown;
  reason?: unknown;
};

const activeStatuses = ['Dispatched', 'Picked Up', 'Out for Delivery'];

export async function POST(request: Request) {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Admin access is required.' }, { status: 401 });
  if (!hasAdminPermission(session, 'can_manage_orders')) {
    return NextResponse.json({ error: 'Delivery operations access is required.' }, { status: 403 });
  }
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Request origin could not be verified.' }, { status: 403 });
  }

  let body: ResolveBody;
  try {
    body = await request.json() as ResolveBody;
  } catch {
    return NextResponse.json({ error: 'A valid delivery resolution is required.' }, { status: 400 });
  }
  const action = typeof body.action === 'string' ? body.action : '';
  const database = createServerSupabaseClient();
  if (!database) return NextResponse.json({ error: 'Delivery data access is not configured on the server.' }, { status: 503 });

  if (action === 'notify_delayed') {
    const orderId = Number(body.orderId);
    if (!Number.isSafeInteger(orderId) || orderId <= 0) {
      return NextResponse.json({ error: 'A valid delivery order is required.' }, { status: 400 });
    }
    const { data: order, error } = await database.from('orders')
      .select('id,status,delivery_eta_minutes,delivery_eta_updated_at,rider_phone')
      .eq('id', orderId)
      .maybeSingle();
    if (error) {
      console.error('[AdminDeliveryResolution] Could not verify delayed order:', error);
      return NextResponse.json({ error: 'Delivery order could not be verified.' }, { status: 503 });
    }
    const etaAt = order?.delivery_eta_updated_at ? new Date(order.delivery_eta_updated_at).getTime() : NaN;
    const etaMinutes = order?.delivery_eta_minutes == null ? NaN : Number(order.delivery_eta_minutes);
    if (!order || !activeStatuses.includes(order.status || '')
      || !Number.isFinite(etaAt) || !Number.isFinite(etaMinutes) || etaMinutes < 0
      || Date.now() <= etaAt + etaMinutes * 60_000) {
      return NextResponse.json({ error: 'A customer delay update is only available after a saved delivery ETA has passed.' }, { status: 409 });
    }
    const warning = await sendCustomerDeliveryAlert(
      request.url,
      orderId,
      'Delivery Delayed',
      order.delivery_eta_updated_at ? `eta-${Date.parse(order.delivery_eta_updated_at)}` : undefined
    );
    return NextResponse.json({ notified: !warning, ...(warning ? { warning } : {}) }, {
      headers: { 'Cache-Control': 'no-store' }
    });
  }

  const attemptId = Number(body.attemptId);
  const scheduledAt = typeof body.scheduledAt === 'string' && body.scheduledAt
    ? new Date(body.scheduledAt)
    : null;
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  const riderPhone = typeof body.riderPhone === 'string' ? body.riderPhone.trim() : null;
  if (!['retry', 'reschedule', 'reassign'].includes(action)
    || !Number.isSafeInteger(attemptId) || attemptId <= 0
    || reason.length < 8 || reason.length > 500
    || (action === 'reschedule' && (!scheduledAt || !Number.isFinite(scheduledAt.getTime())))
    || (action === 'reassign' && !riderPhone)) {
    return NextResponse.json({ error: 'Choose a resolution, provide its required details, and include an audit reason of 8–500 characters.' }, { status: 400 });
  }

  const { data: resolution, error: resolutionError } = await database.rpc('resolve_rider_delivery_attempt', {
    p_attempt_id: attemptId,
    p_action: action,
    p_scheduled_at: action === 'reschedule' ? scheduledAt?.toISOString() : null,
    p_new_rider_phone: action === 'reassign' ? riderPhone : null,
    p_admin: session.email || session.staff_id || session.role || 'admin',
    p_reason: reason
  });
  if (resolutionError) {
    console.error('[AdminDeliveryResolution] Could not resolve delivery attempt:', resolutionError);
    const conflict = /no longer open|no longer an active delivery|assigned rider changed|choose a delivery time|replacement rider|capacity/i.test(resolutionError.message);
    return NextResponse.json({
      error: /resolve_rider_delivery_attempt|delivery_attempts|schema cache/i.test(resolutionError.message)
        ? 'Delivery attempt resolution is not installed. Apply supabase/DELIVERY_ATTEMPTS_AND_RESOLUTION_MIGRATION.sql.'
        : conflict
          ? resolutionError.message
          : 'The delivery issue could not be resolved.'
    }, { status: conflict ? 409 : 503 });
  }

  const orderId = Number(resolution?.order_id);
  let warning: string | undefined;
  if (action === 'reassign' && typeof resolution?.rider_phone === 'string') {
    try {
      const alert = await alertAssignedRider(database, orderId, resolution.rider_phone);
      warning = alert.warning || undefined;
    } catch (error) {
      console.error('[AdminDeliveryResolution] Reassignment saved but rider alert failed:', error);
      warning = 'The rider was reassigned, but the rider alert could not be sent.';
    }
  }

  const notificationStatus = action === 'reschedule' ? 'Delivery Rescheduled' : 'Delivery Delayed';
  const attemptKey = typeof resolution?.attempt_id === 'number' ? `attempt-${resolution.attempt_id}` : undefined;
  const notificationWarning = await sendCustomerDeliveryAlert(request.url, orderId, notificationStatus, attemptKey);
  if (notificationWarning) {
    warning = [warning, notificationWarning].filter(Boolean).join(' ');
  }

  return NextResponse.json({
    resolved: true,
    resolution,
    ...(warning ? { warning } : {})
  }, { headers: { 'Cache-Control': 'no-store' } });
}
