import { NextResponse } from 'next/server';
import { getAdminSession, hasAdminPermission } from '@/lib/adminAccess.server';
import { createServerSupabaseClient } from '@/lib/serverSupabase';
import { getGreedyRoadTimeStopOrder } from '@/lib/deliveryRoutePlanning.mjs';
import { routingEngine, type GeoPoint } from '@/lib/engines/routingEngine';

export const dynamic = 'force-dynamic';

const activeStatuses = ['Dispatched', 'Picked Up', 'Out for Delivery'];

function validPoint(latitude: unknown, longitude: unknown): GeoPoint | null {
  if ((typeof latitude !== 'number' && typeof latitude !== 'string')
    || (typeof longitude !== 'number' && typeof longitude !== 'string')
    || (typeof latitude === 'string' && !latitude.trim())
    || (typeof longitude === 'string' && !longitude.trim())) return null;
  const lat = Number(latitude);
  const lng = Number(longitude);
  return Number.isFinite(lat) && lat >= -90 && lat <= 90
    && Number.isFinite(lng) && lng >= -180 && lng <= 180
    ? { latitude: lat, longitude: lng }
    : null;
}

export async function POST(request: Request) {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Admin access is required.' }, { status: 401 });
  if (!hasAdminPermission(session, 'can_manage_orders')) {
    return NextResponse.json({ error: 'Delivery operations access is required.' }, { status: 403 });
  }

  let body: { riderPhone?: unknown; orderIds?: unknown };
  try {
    body = await request.json() as typeof body;
  } catch {
    return NextResponse.json({ error: 'Choose a rider and at least two active delivery orders.' }, { status: 400 });
  }
  const riderPhone = typeof body.riderPhone === 'string' ? body.riderPhone.trim() : '';
  const orderIds = Array.isArray(body.orderIds) ? body.orderIds : [];
  if (!riderPhone || riderPhone.length > 30 || orderIds.length < 2 || orderIds.length > 10
    || orderIds.some(id => typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0)
    || new Set(orderIds).size !== orderIds.length) {
    return NextResponse.json({ error: 'Choose one rider and 2–10 unique active delivery orders.' }, { status: 400 });
  }

  const database = createServerSupabaseClient();
  if (!database) {
    return NextResponse.json({ error: 'Delivery data access is not configured on the server.' }, { status: 503 });
  }

  const [riderResult, ordersResult] = await Promise.all([
    database.from('rider_status')
      .select('rider_name,rider_phone,status,verification_status,last_known_lat,last_known_lng,location_updated_at,updated_at')
      .eq('rider_phone', riderPhone)
      .maybeSingle(),
    database.from('orders')
      .select('id,status,rider_phone,customer_name,latitude,longitude,delivery_address,delivery_area,delivery_building,delivery_landmark')
      .in('id', orderIds)
      .eq('rider_phone', riderPhone)
  ]);
  if (riderResult.error || ordersResult.error) {
    console.error('[AdminDeliveryRoutePlan] Could not verify rider or orders:', riderResult.error || ordersResult.error);
    return NextResponse.json({ error: 'The rider or selected delivery orders could not be verified.' }, { status: 503 });
  }

  const rider = riderResult.data;
  if (!rider || rider.verification_status !== 'Verified') {
    return NextResponse.json({ error: 'A verified rider is required to plan a route.' }, { status: 409 });
  }
  const heartbeatAt = rider.updated_at ? new Date(rider.updated_at).getTime() : 0;
  if (!['Idle', 'Delivering'].includes(rider.status || '')
    || !Number.isFinite(heartbeatAt) || Date.now() < heartbeatAt || Date.now() - heartbeatAt > 15 * 60 * 1000) {
    return NextResponse.json({ error: 'The rider must be online before a route can be planned.' }, { status: 409 });
  }
  const origin = validPoint(rider.last_known_lat, rider.last_known_lng);
  const locationAt = rider.location_updated_at ? new Date(rider.location_updated_at).getTime() : 0;
  if (!origin || !Number.isFinite(locationAt) || Date.now() < locationAt || Date.now() - locationAt > 5 * 60 * 1000) {
    return NextResponse.json({ error: 'This rider needs a fresh GPS location before a route can be planned.' }, { status: 409 });
  }

  const orders = ordersResult.data || [];
  if (orders.length !== orderIds.length || orders.some(order => !activeStatuses.includes(order.status || ''))) {
    return NextResponse.json({ error: 'Every selected order must still be active and assigned to this rider.' }, { status: 409 });
  }
  const orderById = new Map(orders.map(order => [Number(order.id), order]));
  const orderedOrders = orderIds.flatMap(id => {
    const order = orderById.get(id);
    return order ? [order] : [];
  });
  if (orderedOrders.length !== orderIds.length) {
    return NextResponse.json({ error: 'One or more selected orders are no longer available for planning.' }, { status: 409 });
  }
  const destinations = orderedOrders.map(order => validPoint(order?.latitude, order?.longitude));
  if (destinations.some(point => !point)) {
    return NextResponse.json({ error: 'Every selected delivery must have a valid map pin.' }, { status: 409 });
  }

  try {
    const points = destinations.filter((point): point is GeoPoint => point !== null);
    const matrix = await routingEngine.computeRoadDistanceMatrix([origin, ...points], points);
    const stopOrder = getGreedyRoadTimeStopOrder(matrix.durationsSeconds);
    const orderedPoints = stopOrder.map(index => points[index]);
    const route = await routingEngine.computeOsrmRouteThroughPoints([origin, ...orderedPoints]);
    const stops = stopOrder.map(index => {
      const order = orderedOrders[index];
      if (!order) throw new Error('ROUTING: A selected stop is no longer available.');
      return {
        orderId: Number(order.id),
        customerName: order.customer_name,
        address: [
          order.delivery_building,
          order.delivery_address,
          order.delivery_area,
          order.delivery_landmark ? `Near ${order.delivery_landmark}` : null
        ].filter(Boolean).join(' · ') || 'Delivery address not recorded',
        latitude: points[index].latitude,
        longitude: points[index].longitude
      };
    });

    return NextResponse.json({
      riderName: rider.rider_name,
      riderPhone,
      origin,
      stops,
      provider: route.provider,
      distanceKm: Number(route.distanceKm.toFixed(2)),
      durationMinutes: Math.ceil(route.durationMinutes),
      encodedPolyline: route.encodedPolyline,
      calculatedAt: route.calculatedAt,
      suggestionType: 'road_time_heuristic'
    }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Road routing is unavailable.';
    console.error('[AdminDeliveryRoutePlan] Could not calculate multi-stop route:', message);
    return NextResponse.json({ error: message }, { status: 503 });
  }
}
