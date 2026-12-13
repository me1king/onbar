import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { summarizeMerchantDeliveryReliability } from '@/lib/merchantDeliveryReliability.mjs';

export const dynamic = 'force-dynamic';

type FulfillmentEvent = {
  order_id: number;
  event_type: string;
  occurred_at: string;
};

type OrderRow = {
  id: number;
  status: string | null;
  delivery_eta_minutes: number | null;
  delivery_eta_updated_at: string | null;
  delivered_at: string | null;
};

export async function GET(request: Request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const publicKey = (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )?.trim();
  if (!url || !serviceKey || !publicKey) {
    return NextResponse.json({ error: 'Merchant delivery reporting is not configured on the server.' }, { status: 503 });
  }

  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return NextResponse.json({ error: 'Sign in to view delivery reliability.' }, { status: 401 });
  const options = { auth: { autoRefreshToken: false, persistSession: false } };
  const auth = createClient(url, publicKey, options);
  const database = createClient(url, serviceKey, options);
  const { data: authData, error: authError } = await auth.auth.getUser(token);
  const user = authData.user;
  const email = user?.email?.trim().toLowerCase();
  if (authError || !user || !(user.email_confirmed_at || user.confirmed_at) || !email) {
    return NextResponse.json({ error: 'A verified merchant owner account is required.' }, { status: 401 });
  }

  const applicationId = new URL(request.url).searchParams.get('applicationId') || '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(applicationId)) {
    return NextResponse.json({ error: 'Choose a valid merchant business.' }, { status: 400 });
  }

  const { data: application, error: applicationError } = await database
    .from('merchant_applications')
    .select('id, status, email, account_user_id')
    .eq('id', applicationId)
    .maybeSingle();
  if (applicationError) {
    console.error('[MerchantDeliveryReliability] Could not verify merchant ownership:', applicationError);
    return NextResponse.json({ error: 'Your merchant access could not be verified.' }, { status: 503 });
  }
  if (!application
    || application.status !== 'approved'
    || (application.account_user_id !== user.id && String(application.email || '').trim().toLowerCase() !== email)) {
    return NextResponse.json({ error: 'An approved business linked to your account is required.' }, { status: 404 });
  }

  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const events: FulfillmentEvent[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await database
      .from('merchant_fulfillment_events')
      .select('order_id, event_type, occurred_at')
      .eq('application_id', applicationId)
      .gte('occurred_at', since)
      .order('occurred_at')
      .range(from, from + 999);
    if (error) {
      console.error('[MerchantDeliveryReliability] Could not load fulfillment events:', error);
      return NextResponse.json({
        error: /merchant_fulfillment_events|schema cache|does not exist/i.test(error.message)
          ? 'Delivery event reporting is unavailable. Apply supabase/MERCHANT_OPERATIONS_MIGRATION.sql.'
          : 'Delivery events could not be loaded.'
      }, { status: 503 });
    }
    events.push(...(data || []));
    if (!data || data.length < 1000) break;
  }

  const orderIds = [...new Set(events.map(event => Number(event.order_id)).filter(Number.isSafeInteger))];
  const orders: OrderRow[] = [];
  for (let offset = 0; offset < orderIds.length; offset += 200) {
    const ids = orderIds.slice(offset, offset + 200);
    const { data, error } = await database.from('orders')
      .select('id,status,delivery_eta_minutes,delivery_eta_updated_at,delivered_at')
      .in('id', ids);
    if (error) {
      console.error('[MerchantDeliveryReliability] Could not load order delivery data:', error);
      return NextResponse.json({
        error: /delivery_eta_minutes|schema cache|does not exist/i.test(error.message)
          ? 'Delivery ETA data is unavailable. Apply supabase/DELIVERY_ENGINE_AND_BUZZ_MIGRATION.sql.'
          : 'Order delivery data could not be loaded.'
      }, { status: 503 });
    }
    orders.push(...(data || []));
  }

  return NextResponse.json({
    summary: summarizeMerchantDeliveryReliability({ events, orders }),
    generatedAt: new Date().toISOString()
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}
