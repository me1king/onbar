import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { findMerchantStaffMembership } from '@/lib/merchantStaff.server';
import { getMerchantPlanAccess } from '@/lib/merchantPlanAccess.server';
import { getFreshRiderLocation } from '@/lib/merchantRiderTracking.mjs';

export const dynamic = 'force-dynamic';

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

function unavailable(error: unknown) {
  const message = error instanceof Error ? error.message : '';
  console.error('[MerchantRiderTracking] Could not load active delivery locations:', error);
  return NextResponse.json({
    error: /last_known_lat|last_known_lng|location_updated_at|merchant_fulfillment_events|merchant_order_item_trace|merchant_rider_invites|schema cache|does not exist/i.test(message)
      ? 'Live rider tracking is not installed. Apply the dispatch, rider GPS, merchant operations, and rider-connection migrations.'
      : 'Active delivery locations could not be loaded.'
  }, { status: 503 });
}

export async function GET(request: Request) {
  const clients = getClients();
  if (!clients) return NextResponse.json({ error: 'Merchant rider tracking is not configured.' }, { status: 503 });
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return NextResponse.json({ error: 'Sign in to view active delivery locations.' }, { status: 401 });
  const { data: authData, error: authError } = await clients.auth.auth.getUser(token);
  const user = authData.user;
  const email = user?.email?.trim().toLowerCase() || '';
  if (authError || !user || !(user.email_confirmed_at || user.confirmed_at)) {
    return NextResponse.json({ error: 'A verified merchant account is required.' }, { status: 401 });
  }

  const applicationId = new URL(request.url).searchParams.get('applicationId') || '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(applicationId)) {
    return NextResponse.json({ error: 'Choose a valid business location.' }, { status: 400 });
  }

  try {
    const { data: application, error: applicationError } = await clients.database.from('merchant_applications')
      .select('id,status,email,account_user_id')
      .eq('id', applicationId)
      .maybeSingle();
    if (applicationError) throw applicationError;
    if (!application || application.status !== 'approved') {
      return NextResponse.json({ error: 'An approved business location is required.' }, { status: 404 });
    }

    let role: string | null = null;
    if (application.account_user_id === user.id
      || String(application.email || '').trim().toLowerCase() === email) {
      role = 'owner';
    } else {
      const membership = await findMerchantStaffMembership(clients.database, applicationId, user.id, email);
      role = membership?.role || null;
    }
    if (!role) return NextResponse.json({ error: 'This business is not linked to your verified account.' }, { status: 403 });
    if (!['owner', 'manager'].includes(role)) {
      return NextResponse.json({ error: 'Only the owner or a manager can view active rider locations.' }, { status: 403 });
    }

    const planAccess = await getMerchantPlanAccess(clients.database, applicationId);
    if (!planAccess.features.riderTracking) {
      return NextResponse.json({ error: 'Active-delivery rider locations require an active Growth or Multi-location subscription.' }, { status: 403 });
    }

    const { data: fulfillment, error: fulfillmentError } = await clients.database.from('merchant_fulfillment_events')
      .select('order_id')
      .eq('application_id', applicationId)
      .in('event_type', ['handed_to_rider', 'collected'])
      .order('occurred_at', { ascending: false })
      .limit(1000);
    if (fulfillmentError) throw fulfillmentError;
    const orderIds = [...new Set((fulfillment || []).map(event => Number(event.order_id)).filter(Number.isSafeInteger))];
    if (!orderIds.length) {
      return NextResponse.json({ deliveries: [] }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
    }

    const { data: orders, error: ordersError } = await clients.database.from('orders')
      .select('id,status,rider_name,rider_phone,created_at')
      .in('id', orderIds)
      .in('status', ['Dispatched', 'Picked Up', 'Out for Delivery'])
      .not('rider_phone', 'is', null)
      .order('created_at', { ascending: false });
    if (ordersError) throw ordersError;
    const phones = [...new Set((orders || []).map(order => order.rider_phone).filter((phone): phone is string => Boolean(phone)))];
    const { data: riders, error: ridersError } = phones.length
      ? await clients.database.from('rider_status')
        .select('rider_phone,rider_name,status,verification_status,last_known_lat,last_known_lng,location_updated_at')
        .in('rider_phone', phones)
      : { data: [], error: null };
    if (ridersError) throw ridersError;
    const riderByPhone = new Map((riders || []).map(rider => [rider.rider_phone, rider]));
    const now = Date.now();
    const deliveries = (orders || []).map(order => {
      const rider = riderByPhone.get(order.rider_phone);
      const location = getFreshRiderLocation({
        verificationStatus: rider?.verification_status,
        status: rider?.status,
        latitude: rider?.last_known_lat,
        longitude: rider?.last_known_lng,
        updatedAt: rider?.location_updated_at,
        now
      });
      const updatedAt = rider?.location_updated_at ? new Date(rider.location_updated_at) : null;
      return {
        orderId: order.id,
        status: order.status,
        riderName: rider?.rider_name || order.rider_name || 'Assigned rider',
        location,
        lastLocationUpdateAt: updatedAt && Number.isFinite(updatedAt.getTime()) ? updatedAt.toISOString() : null
      };
    });
    return NextResponse.json({ deliveries }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
  } catch (error) {
    return unavailable(error);
  }
}
