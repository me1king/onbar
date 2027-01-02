import { NextResponse } from 'next/server';
import { getAdminSession, hasAdminPermission } from '@/lib/adminAccess.server';
import { createServerSupabaseClient } from '@/lib/serverSupabase';
import { summarizeMerchantDeliveryReliability } from '@/lib/merchantDeliveryReliability.mjs';
import { summarizeFirstAttemptSuccess } from '@/lib/deliveryAttemptMetrics.mjs';

export const dynamic = 'force-dynamic';

const deliveryStatuses = ['Paid', 'Dispatched', 'Picked Up', 'Out for Delivery', 'Delivered', 'Cancelled'];

export async function GET() {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Admin access is required.' }, { status: 401 });
  if (!hasAdminPermission(session, 'can_manage_orders')) {
    return NextResponse.json({ error: 'Delivery operations access is required.' }, { status: 403 });
  }

  const database = createServerSupabaseClient();
  if (!database) {
    return NextResponse.json({ error: 'Delivery data access is not configured on the server.' }, { status: 503 });
  }

  const [ordersResult, ridersResult, waitingCount, transitCount, deliveredCount] = await Promise.all([
    database.from('orders')
      .select('id,created_at,customer_name,customer_phone,customer_email,status,total_price,delivery_cost,delivery_address,delivery_area,delivery_building,delivery_landmark,delivery_instructions,delivery_eta_minutes,delivery_eta_updated_at,delivered_at,latitude,longitude,rider_name,rider_phone')
      .in('status', deliveryStatuses)
      .order('created_at', { ascending: false })
      .limit(150),
    database.from('rider_status')
      .select('id,rider_name,rider_phone,vehicle_type,vehicle_reg,status,verification_status,battery_level,battery_updated_at,last_known_lat,last_known_lng,location_updated_at,updated_at,max_deliveries')
      .order('rider_name', { ascending: true })
      .limit(250),
    database.from('orders')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'Paid')
      .is('rider_phone', null),
    database.from('orders')
      .select('id', { count: 'exact', head: true })
      .in('status', ['Dispatched', 'Picked Up', 'Out for Delivery']),
    database.from('orders')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'Delivered')
  ]);

  const requiredError = ordersResult.error || ridersResult.error
    || waitingCount.error || transitCount.error || deliveredCount.error;
  if (requiredError) {
    console.error('[AdminDelivery] Could not load delivery operations:', requiredError);
    if (/battery_updated_at/i.test(requiredError.message)) {
      return NextResponse.json({ error: 'Battery telemetry fields are not installed. Apply supabase/RIDER_BATTERY_TELEMETRY_MIGRATION.sql.' }, { status: 503 });
    }
    const missingDeliveryFields = /delivery_address|delivery_area|delivery_building|delivery_landmark|delivery_instructions|delivery_eta_minutes|delivery_eta_updated_at|delivered_at|last_known_lat|location_updated_at|rider_status/i.test(requiredError.message);
    return NextResponse.json({
      error: missingDeliveryFields
        ? 'Delivery schema is incomplete. Apply DISPATCH_MIGRATION.sql and DELIVERY_ENGINE_AND_BUZZ_MIGRATION.sql, then refresh.'
        : 'Delivery operations could not be loaded. Check the database connection and migration status.'
    }, { status: 503 });
  }

  const now = Date.now();
  const riders = (ridersResult.data || []).map(rider => {
    const heartbeatAt = rider.updated_at ? new Date(rider.updated_at).getTime() : 0;
    const locationAt = rider.location_updated_at ? new Date(rider.location_updated_at).getTime() : 0;
    const online = rider.verification_status === 'Verified'
      && ['Idle', 'Delivering'].includes(rider.status || '')
      && heartbeatAt > 0 && now >= heartbeatAt && now - heartbeatAt <= 15 * 60 * 1000;
    const locationFresh = online && locationAt > 0 && now >= locationAt && now - locationAt <= 5 * 60 * 1000;
    const latitude = locationFresh ? Number(rider.last_known_lat) : null;
    const longitude = locationFresh ? Number(rider.last_known_lng) : null;
    const validLocation = latitude !== null && Number.isFinite(latitude) && latitude >= -90 && latitude <= 90
      && longitude !== null && Number.isFinite(longitude) && longitude >= -180 && longitude <= 180;

    return {
      ...rider,
      online,
      locationFresh: Boolean(validLocation),
      lat: validLocation ? latitude : null,
      lng: validLocation ? longitude : null,
      location_updated_at: locationFresh ? rider.location_updated_at : null
    };
  });

  const activitySince = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
  const attemptWindowStart = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();
  const { data: events, error: eventsError } = await database
    .from('delivery_events')
    .select('id,order_id,from_status,to_status,actor_type,actor_id,metadata,created_at')
    .gte('created_at', activitySince)
    .order('created_at', { ascending: false })
    .limit(40);

  if (eventsError) console.error('[AdminDelivery] Delivery event history is unavailable:', eventsError);

  const { data: issueEvents, error: issueEventsError } = await database
    .from('delivery_events')
    .select('id,order_id,to_status,actor_id,metadata,created_at')
    .like('to_status', 'Issue reported:%')
    .gte('created_at', activitySince)
    .order('created_at', { ascending: false })
    .limit(25);
  if (issueEventsError) console.error('[AdminDelivery] Rider issue reports are unavailable:', issueEventsError);

  const issueOrderIds = [...new Set((issueEvents || []).map(event => Number(event.order_id)).filter(Number.isSafeInteger))];
  const issueOrderResult = issueOrderIds.length
    ? await database.from('orders').select('id,status').in('id', issueOrderIds)
    : { data: [], error: null };
  if (issueOrderResult.error) console.error('[AdminDelivery] Rider issue order state is unavailable:', issueOrderResult.error);
  const activeIssueOrderIds = new Set((issueOrderResult.data || [])
    .filter(order => ['Dispatched', 'Picked Up', 'Out for Delivery'].includes(order.status || ''))
    .map(order => Number(order.id)));

  const [openAttemptsResult, recentProofsResult] = await Promise.all([
    database.from('delivery_attempts')
      .select('id,order_id,rider_phone,attempt_number,arrived_at,completed_at,failure_reason,failure_details,resolution_status,scheduled_at')
      .eq('resolution_status', 'open')
      .order('arrived_at', { ascending: false })
      .limit(100),
    database.from('delivery_attempts')
      .select('id,order_id,attempt_number,rider_phone,completed_at,proof_path')
      .eq('status', 'delivered')
      .not('proof_path', 'is', null)
      .gte('completed_at', activitySince)
      .order('completed_at', { ascending: false })
      .limit(30)
  ]);
  if (openAttemptsResult.error) console.error('[AdminDelivery] Open attempt queue is unavailable:', openAttemptsResult.error);
  if (recentProofsResult.error) console.error('[AdminDelivery] Delivery proof records are unavailable:', recentProofsResult.error);

  const attemptMetricRows = [];
  let attemptMetricsWarning: string | null = null;
  for (let offset = 0; ; offset += 1000) {
    const { data: batch, error: attemptError } = await database.from('delivery_attempts')
      .select('order_id,attempt_number,status')
      .gte('arrived_at', attemptWindowStart)
      .order('arrived_at', { ascending: true })
      .range(offset, offset + 999);
    if (attemptError) {
      console.error('[AdminDelivery] First-attempt success data is unavailable:', attemptError);
      attemptMetricsWarning = /delivery_attempts|schema cache/i.test(attemptError.message)
        ? 'First-attempt success is not available until supabase/DELIVERY_ATTEMPTS_AND_RESOLUTION_MIGRATION.sql is applied.'
        : 'First-attempt success is unavailable because delivery attempt data could not be loaded.';
      break;
    }
    attemptMetricRows.push(...(batch || []));
    if (!batch || batch.length < 1000) break;
  }
  const attemptSummary = attemptMetricsWarning
    ? null
    : summarizeFirstAttemptSuccess(attemptMetricRows);

  const proofResults = await Promise.all((recentProofsResult.data || []).map(async proof => {
    if (!proof.proof_path) return null;
    const { data, error } = await database.storage.from('delivery-proof').createSignedUrl(proof.proof_path, 10 * 60);
    if (error) {
      console.error('[AdminDelivery] Could not create a private delivery proof link:', error);
      return null;
    }
    return {
      id: proof.id,
      order_id: proof.order_id,
      attempt_number: proof.attempt_number,
      rider_phone: proof.rider_phone,
      completed_at: proof.completed_at,
      url: data.signedUrl
    };
  }));
  const proofs = proofResults.filter((proof): proof is NonNullable<typeof proof> => Boolean(proof));

  const etaSince = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();
  const etaOrders = [];
  let etaMetricsWarning: string | null = null;
  for (let offset = 0; ; offset += 1000) {
    const { data: etaBatch, error: etaError } = await database.from('orders')
      .select('id,status,delivery_eta_minutes,delivery_eta_updated_at,delivered_at')
      .gte('created_at', etaSince)
      .order('created_at', { ascending: true })
      .range(offset, offset + 999);
    if (etaError) {
      console.error('[AdminDelivery] ETA performance data is unavailable:', etaError);
      etaMetricsWarning = 'ETA accuracy is unavailable because delivery ETA data could not be loaded.';
      break;
    }
    etaOrders.push(...(etaBatch || []));
    if (!etaBatch || etaBatch.length < 1000) break;
  }
  const etaSummary = etaMetricsWarning
    ? null
    : summarizeMerchantDeliveryReliability({ orders: etaOrders });

  const orders = ordersResult.data || [];
  const fleetOnline = riders.filter(rider => rider.online).length;
  const locationsFresh = riders.filter(rider => rider.locationFresh).length;

  return NextResponse.json({
    orders,
    riders,
    activity: eventsError ? [] : events || [],
    issues: issueEventsError || issueOrderResult.error ? [] : (issueEvents || [])
      .filter(event => activeIssueOrderIds.has(Number(event.order_id))
        && (event.metadata?.attempt_id == null
          || !Number.isSafeInteger(Number(event.metadata.attempt_id))))
      .map(event => ({
      id: event.id,
      order_id: event.order_id,
      label: typeof event.metadata?.label === 'string' ? event.metadata.label : event.to_status.replace(/^Issue reported:\s*/, ''),
      details: typeof event.metadata?.details === 'string' ? event.metadata.details : null,
      actor_id: event.actor_id,
      created_at: event.created_at
    })),
    activityWarning: eventsError
      ? 'Delivery event history is unavailable. Apply DELIVERY_ENGINE_AND_BUZZ_MIGRATION.sql to enable the audit timeline.'
      : null,
    issuesWarning: issueEventsError
      ? 'Rider issue reports are unavailable. Apply DELIVERY_ENGINE_AND_BUZZ_MIGRATION.sql to enable the exception queue.'
      : issueOrderResult.error
        ? 'Rider issue reports are hidden because the current order status could not be verified.'
        : null,
    etaMetricsWarning,
    attemptMetricsWarning,
    attemptsWarning: openAttemptsResult.error
      ? /delivery_attempts|schema cache/i.test(openAttemptsResult.error.message)
        ? 'Delivery attempt tracking is not installed. Apply supabase/DELIVERY_ATTEMPTS_AND_RESOLUTION_MIGRATION.sql.'
        : 'Open delivery attempt records could not be loaded.'
      : null,
    proofsWarning: recentProofsResult.error
      ? 'Private proof-of-delivery records could not be loaded.'
      : proofResults.some(proof => proof === null)
        ? 'One or more private proof photos could not be opened.'
        : null,
    attempts: openAttemptsResult.data || [],
    proofs,
    metrics: {
      waitingDispatch: waitingCount.count || 0,
      inTransit: transitCount.count || 0,
      verifiedOnlineRiders: fleetOnline,
      freshRiderLocations: locationsFresh,
      completedDeliveries: deliveredCount.count || 0,
      etaOnTimePercent: etaSummary?.onTimePercent ?? null,
      etaCompletedWithData: etaSummary?.completedWithEta ?? null,
      etaTrackedCount: etaSummary?.trackedEtaCount ?? null,
      etaMissingCount: etaSummary?.missingEtaCount ?? null,
      firstAttemptSuccessPercent: attemptSummary?.firstAttemptSuccessPercent ?? null,
      firstAttemptCompletedWithData: attemptSummary?.completedWithAttempts ?? null,
      firstAttemptSuccessCount: attemptSummary?.firstAttemptSuccessCount ?? null
    },
    updatedAt: new Date().toISOString()
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}
