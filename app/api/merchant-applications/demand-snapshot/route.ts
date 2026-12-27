import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { isSameOriginRequest } from '@/lib/adminAccess.server';

export const dynamic = 'force-dynamic';

const recentRequests = new Map<string, { count: number; resetAt: number }>();

function getDatabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return url && key ? createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } }) : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  }

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!isRecord(parsed)) throw new Error();
    body = parsed;
  } catch {
    return NextResponse.json({ error: 'Provide a valid local demand request.' }, { status: 400 });
  }
  const latitude = body.latitude;
  const longitude = body.longitude;
  const productIds = body.productIds;
  const radiusKm = body.radiusKm ?? 10;
  if (typeof latitude !== 'number' || !Number.isFinite(latitude) || latitude < -90 || latitude > 90
    || typeof longitude !== 'number' || !Number.isFinite(longitude) || longitude < -180 || longitude > 180
    || typeof radiusKm !== 'number' || !Number.isFinite(radiusKm) || radiusKm < 1 || radiusKm > 25
    || !Array.isArray(productIds) || productIds.length < 1 || productIds.length > 50
    || !productIds.every(id => Number.isSafeInteger(id) && Number(id) > 0)
    || new Set(productIds).size !== productIds.length) {
    return NextResponse.json({ error: 'Choose a valid shop location and up to 50 catalog products.' }, { status: 400 });
  }

  const address = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    || request.headers.get('x-real-ip')?.trim()
    || 'unknown';
  const now = Date.now();
  if (recentRequests.size > 1_000) {
    for (const [key, entry] of recentRequests) {
      if (entry.resetAt <= now) recentRequests.delete(key);
    }
  }
  const prior = recentRequests.get(address);
  if (prior && prior.resetAt > now && prior.count >= 20) {
    return NextResponse.json({ error: 'Too many local demand checks. Try again later.' }, { status: 429 });
  }
  recentRequests.set(address, prior && prior.resetAt > now
    ? { count: prior.count + 1, resetAt: prior.resetAt }
    : { count: 1, resetAt: now + 60 * 60 * 1000 });

  const database = getDatabase();
  if (!database) {
    return NextResponse.json({ error: 'Local demand insights are not configured.' }, { status: 503 });
  }
  const { data, error } = await database.rpc('merchant_local_demand_snapshot', {
    p_latitude: latitude,
    p_longitude: longitude,
    p_product_ids: productIds,
    p_radius_km: radiusKm,
    p_days: 90
  });
  if (error) {
    console.error('[MerchantLocalDemand] Could not load aggregate demand:', error);
    return NextResponse.json({
      error: /merchant_local_demand_snapshot|analytics_consent|schema cache/i.test(error.message)
        ? 'Privacy-safe demand insights are not installed yet. Apply supabase/MERCHANT_ONBOARDING_GROWTH_MIGRATION.sql after the customer-consent migration.'
        : 'Local demand insights could not be loaded.'
    }, { status: 503 });
  }
  if (!Array.isArray(data)) {
    console.error('[MerchantLocalDemand] Snapshot function returned an invalid result:', data);
    return NextResponse.json({ error: 'Local demand insights returned an invalid result.' }, { status: 503 });
  }
  return NextResponse.json({ radiusKm, lookbackDays: 90, products: data }, {
    headers: { 'Cache-Control': 'private, no-store, max-age=0' }
  });
}
