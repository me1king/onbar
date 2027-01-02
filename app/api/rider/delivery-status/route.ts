import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { verifyRiderSession } from '@/lib/riderSession.server';

export const dynamic = 'force-dynamic';

const allowedTransitions: Record<string, string> = {
  Dispatched: 'Picked Up',
  'Picked Up': 'Out for Delivery',
  'Out for Delivery': 'Delivered'
};
async function recordMerchantDeliveryAndRewards(
  database: SupabaseClient,
  orderId: number,
  customerUserId: string | null
) {
  const { data: traces, error: traceError } = await database
    .from('merchant_order_item_trace')
    .select('merchant_product_batches!inner(application_id), order_items!inner(order_id)')
    .eq('order_items.order_id', orderId);
  if (traceError) {
    console.error('[RiderDelivery] Delivered status saved but merchant order traces could not be loaded:', traceError);
    return 'Delivery was saved, but merchant delivery records could not be updated.';
  }
  const applicationIds = [...new Set((traces || []).flatMap((trace: {
    merchant_product_batches?: { application_id?: string } | { application_id?: string }[] | null;
  }) => {
    const batches = Array.isArray(trace.merchant_product_batches)
      ? trace.merchant_product_batches
      : trace.merchant_product_batches ? [trace.merchant_product_batches] : [];
    return batches.map(batch => batch.application_id).filter((id): id is string => Boolean(id));
  }))];
  if (!applicationIds.length) return undefined;

  const { data: existingEvents, error: eventsError } = await database
    .from('merchant_fulfillment_events')
    .select('id,application_id,event_type')
    .eq('order_id', orderId)
    .in('application_id', applicationIds)
    .order('occurred_at', { ascending: false })
    .order('id', { ascending: false });
  if (eventsError) {
    console.error('[RiderDelivery] Delivered status saved but merchant fulfillment could not be checked:', eventsError);
    return 'Delivery was saved, but merchant delivery records could not be updated.';
  }

  let warning: string | undefined;
  const deliveredApplicationIds: string[] = [];
  for (const applicationId of applicationIds) {
    const latest = (existingEvents || []).find(event => event.application_id === applicationId);
    if (latest?.event_type === 'delivered') {
      deliveredApplicationIds.push(applicationId);
      continue;
    }
    if (!latest || !['handed_to_rider', 'collected'].includes(latest.event_type)) continue;
    const { error } = await database.from('merchant_fulfillment_events').insert({
      order_id: orderId,
      application_id: applicationId,
      event_type: 'delivered',
      actor: 'rider',
      details: { source: 'verified_rider_delivery', customer_id_verified: true }
    });
    if (error) {
      console.error('[RiderDelivery] Delivered status saved but merchant fulfillment event could not be recorded:', error);
      warning = 'Delivery was saved, but a merchant delivery record could not be updated.';
      continue;
    }
    deliveredApplicationIds.push(applicationId);
  }

  if (!customerUserId || !deliveredApplicationIds.length) return warning;
  const { data: programs, error: programsError } = await database
    .from('merchant_loyalty_programs')
    .select('merchant_id,order_application_id,birthday_enabled,birthday_points,milestone_enabled,milestone_points,referral_enabled,referral_points,point_value_ksh,max_reward_cost_pct_of_margin')
    .eq('enabled', true)
    .in('order_application_id', deliveredApplicationIds);
  if (programsError) {
    console.error('[RiderDelivery] Delivery saved but merchant reward programs could not be checked:', programsError);
    return 'Delivery was saved, but merchant reward qualification could not be checked.';
  }

  for (const program of programs || []) {
    const hasBonus = program.birthday_enabled || program.milestone_enabled || program.referral_enabled;
    if (!hasBonus || !program.order_application_id
      || Number(program.point_value_ksh) <= 0
      || Number(program.max_reward_cost_pct_of_margin) <= 0) continue;
    const { error } = await database.rpc('qualify_member_merchant_reward_order', {
      merchant_input: program.merchant_id,
      customer_input: customerUserId,
      order_input: orderId
    });
    if (error) {
      console.error('[RiderDelivery] Delivered order did not qualify for all configured merchant rewards:', {
        orderId,
        merchantId: program.merchant_id,
        code: error.code,
        message: error.message
      });
      warning = 'Delivery was saved, but one or more merchant bonuses could not be verified. No unverified bonus was awarded.';
    }
  }
  return warning;
}

export async function POST(request: Request) {
  const session = verifyRiderSession(request.headers.get('authorization')?.replace(/^Bearer\s+/i, ''));
  if (!session) return NextResponse.json({ error: 'Rider session expired. Sign in again.' }, { status: 401 });

  let body: {
    orderId?: unknown;
    nextStatus?: unknown;
    customerIdVerified?: unknown;
    checkedItemIds?: unknown;
  };
  try {
    body = await request.json() as typeof body;
  } catch {
    return NextResponse.json({ error: 'A valid order ID is required.' }, { status: 400 });
  }
  const orderId = Number(body.orderId);
  const nextStatus = typeof body.nextStatus === 'string' ? body.nextStatus : '';
  if (!Number.isSafeInteger(orderId) || orderId <= 0
    || !['Picked Up', 'Out for Delivery', 'Delivered'].includes(nextStatus)) {
    return NextResponse.json({ error: 'A valid order ID and delivery status are required.' }, { status: 400 });
  }
  if (nextStatus === 'Delivered' && body.customerIdVerified !== true) {
    return NextResponse.json({
      error: 'Check the customer’s ID and verify their one-time handover code before completion.'
    }, { status: 400 });
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceKey) {
    return NextResponse.json({ error: 'Delivery status updates are not configured on the server.' }, { status: 503 });
  }
  const database = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });

  const { data: rider, error: riderError } = await database
    .from('rider_status')
    .select('verification_status')
    .eq('rider_phone', session.phone)
    .maybeSingle();
  if (riderError) {
    console.error('[RiderDelivery] Could not verify rider:', riderError);
    return NextResponse.json({ error: 'Rider authorization could not be verified.' }, { status: 503 });
  }
  if (!rider || rider.verification_status !== 'Verified') {
    return NextResponse.json({ error: 'Only verified riders can update delivery status.' }, { status: 403 });
  }

  const { data: order, error: orderError } = await database
    .from('orders')
    .select('id, user_id, status, rider_phone, payment_method, rider_pickup_arrived_at')
    .eq('id', orderId)
    .maybeSingle();
  if (orderError) {
    console.error('[RiderDelivery] Could not load order:', orderError);
    return NextResponse.json({
      error: /rider_pickup_arrived_at|schema cache/i.test(orderError.message)
        ? 'Rider pickup workflow is not installed. Apply supabase/RIDER_TERMINAL_WORKFLOW_MIGRATION.sql.'
        : 'Order status could not be verified.'
    }, { status: 503 });
  }
  if (!order || order.rider_phone !== session.phone) {
    return NextResponse.json({ error: 'This order is not assigned to your rider account.' }, { status: 404 });
  }
  if (allowedTransitions[order.status] !== nextStatus && order.status !== nextStatus) {
    return NextResponse.json({ error: `This order cannot advance from ${order.status} to ${nextStatus}.` }, { status: 409 });
  }
  if (nextStatus === 'Picked Up' && !order.rider_pickup_arrived_at) {
    return NextResponse.json({ error: 'Record arrival at the merchant before confirming pickup.' }, { status: 409 });
  }
  if (nextStatus === 'Out for Delivery') {
    const { data: latestAttempt, error: attemptError } = await database.from('delivery_attempts')
      .select('resolution_status,scheduled_at')
      .eq('order_id', orderId)
      .order('attempt_number', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (attemptError) {
      console.error('[RiderDelivery] Could not verify a rescheduled attempt:', attemptError);
      return NextResponse.json({
        error: /delivery_attempts|schema cache/i.test(attemptError.message)
          ? 'Delivery attempt tracking is not installed. Apply supabase/DELIVERY_ATTEMPTS_AND_RESOLUTION_MIGRATION.sql.'
          : 'The scheduled delivery window could not be verified.'
      }, { status: 503 });
    }
    if (latestAttempt?.resolution_status === 'rescheduled'
      && latestAttempt.scheduled_at
      && new Date(latestAttempt.scheduled_at).getTime() > Date.now()) {
      return NextResponse.json({ error: 'Wait until the admin-selected delivery time before starting this delivery.' }, { status: 409 });
    }
  }
  let checkedItemIds: number[] = [];
  if (nextStatus === 'Picked Up') {
    if (!Array.isArray(body.checkedItemIds)
      || body.checkedItemIds.some(id => typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0)) {
      return NextResponse.json({ error: 'Check every order item before confirming pickup.' }, { status: 400 });
    }
    const { data: orderItems, error: itemsError } = await database.from('order_items')
      .select('id')
      .eq('order_id', orderId);
    if (itemsError) {
      console.error('[RiderDelivery] Could not verify pickup items:', itemsError);
      return NextResponse.json({ error: 'The order items could not be verified.' }, { status: 503 });
    }
    const requiredIds = (orderItems || []).map(item => Number(item.id));
    checkedItemIds = [...new Set(body.checkedItemIds as number[])];
    if (requiredIds.length === 0 || requiredIds.some(id => !checkedItemIds.includes(id))) {
      return NextResponse.json({ error: 'Confirm every item in the order before pickup.' }, { status: 400 });
    }
  }

  const { data: updatedStatus, error: transitionError } = nextStatus === 'Delivered'
    ? await database.rpc('complete_rider_delivery', {
      p_order_id: orderId,
      p_rider_phone: session.phone,
      p_customer_id_verified: body.customerIdVerified === true
    })
    : await database.rpc('advance_rider_delivery', {
      p_order_id: orderId,
      p_rider_phone: session.phone,
      p_next_status: nextStatus,
      p_delivery_pin: null,
      p_customer_id_verified: false
    });
  if (transitionError) {
    console.error('[RiderDelivery] Could not advance delivery:', transitionError);
    const conflict = /cannot advance|not assigned|invalid delivery status|handover|payment|customer ID|safety issue|blocked|delivery attempt|dispatch must resolve/i.test(transitionError.message);
    return NextResponse.json({
      error: conflict
        ? 'Delivery status, secure handover, or payment changed. Refresh the mission and confirm everything again.'
        : /complete_rider_delivery|delivery_attempts/i.test(transitionError.message)
          ? 'Delivery attempt tracking is not installed. Apply supabase/DELIVERY_ATTEMPTS_AND_RESOLUTION_MIGRATION.sql after the rider safety migrations.'
          : /complete_rider_delivery/i.test(transitionError.message)
          ? 'Delivery completion is not installed. Apply supabase/RIDER_DOORSTEP_PAYMENT_MIGRATION.sql after the rider safety migrations.'
          : /advance_rider_delivery|schema cache/i.test(transitionError.message)
          ? 'Delivery safety migration is missing. Run supabase/RIDER_DELIVERY_SAFETY_MIGRATION.sql after the delivery and dispatch migrations.'
          : 'Delivery status and commission could not be saved.'
    }, { status: conflict ? 409 : 503 });
  }

  const merchantDeliveryWarning = updatedStatus === 'Delivered'
    ? await recordMerchantDeliveryAndRewards(database, orderId, order.user_id)
    : undefined;

  const auditEvents = [];
  if (nextStatus === 'Picked Up') {
    auditEvents.push({
      order_id: orderId,
      from_status: order.status,
      to_status: 'Rider pickup items checked',
      actor_type: 'rider',
      actor_id: session.phone,
      metadata: { checked_item_ids: checkedItemIds }
    });
  }
  if (nextStatus === 'Delivered') {
    auditEvents.push({
      order_id: orderId,
      from_status: order.status,
      to_status: 'Customer ID verified at handover',
      actor_type: 'rider',
      actor_id: session.phone,
      metadata: {
        customer_id_verified: true,
        handover_code_verified: true,
        checked_at: new Date().toISOString()
      }
    });
  }
  let auditWarning: string | undefined;
  if (auditEvents.length > 0) {
    const { error: auditError } = await database.from('delivery_events').insert(auditEvents);
    if (auditError) {
      console.error('[RiderDelivery] Status saved but pickup audit could not be recorded:', auditError);
      auditWarning = 'Delivery status was saved, but the pickup audit could not be recorded.';
    }
  }

  const { data: wallet, error: walletError } = await database
    .from('rider_wallets')
    .select('balance, total_earned')
    .eq('rider_phone', session.phone)
    .maybeSingle();
  if (walletError) console.error('[RiderDelivery] Status saved but wallet refresh failed:', walletError);

  let notificationWarning: string | undefined;
  const notificationSecret = process.env.INTERNAL_API_SECRET?.trim() || process.env.ADMIN_PASSWORD?.trim();
  if (['Picked Up', 'Out for Delivery', 'Delivered'].includes(updatedStatus)) {
    if (!notificationSecret) {
      notificationWarning = 'Delivery status was saved, but automatic customer messages are not configured on the server.';
    } else {
      try {
        const notificationResponse = await fetch(new URL('/api/admin/notify-customer', request.url), {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${notificationSecret}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ orderId, status: updatedStatus }),
          cache: 'no-store'
        });
        const notificationResult = await notificationResponse.json() as { error?: string; ok?: boolean };
        if (!notificationResponse.ok || notificationResult.ok === false) {
          notificationWarning = notificationResult.error || 'Delivery status was saved, but a customer notification could not be sent.';
        }
      } catch (notificationError) {
        console.error('[RiderDelivery] Customer notification request failed:', notificationError);
        notificationWarning = 'Delivery status was saved, but a customer notification could not be sent.';
      }
    }
  }

  return NextResponse.json({
    status: updatedStatus,
    wallet: wallet || undefined,
    ...((walletError || notificationWarning || auditWarning) ? {
      warning: [
        walletError ? 'Delivery status is saved, but wallet totals could not be refreshed.' : null,
        notificationWarning,
        auditWarning,
        merchantDeliveryWarning
      ].filter(Boolean).join(' ')
    } : {})
  }, { headers: { 'Cache-Control': 'no-store' } });
}
