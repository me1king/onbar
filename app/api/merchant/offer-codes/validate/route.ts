import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { isSameOriginRequest } from '@/lib/adminAccess.server';

export const dynamic = 'force-dynamic';

function getDatabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  }
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Enter a valid merchant campaign code.' }, { status: 400 });
  }
  const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
  if (!/^[A-Z0-9_-]{1,40}$/.test(code)) {
    return NextResponse.json({ error: 'Enter a campaign code using letters, numbers, hyphens or underscores.' }, { status: 400 });
  }
  const database = getDatabase();
  if (!database) {
    return NextResponse.json({ error: 'Merchant campaign-code validation is not configured.' }, { status: 503 });
  }
  const { data: offers, error } = await database.from('merchant_promoted_offers')
    .select('id,title,application_id')
    .ilike('offer_code', code)
    .eq('status', 'published')
    .gt('expires_at', new Date().toISOString())
    .limit(2);
  if (error) {
    console.error('[MerchantOfferCode] Could not validate campaign code:', error);
    return NextResponse.json({
      error: /merchant_promoted_offers|schema cache|does not exist/i.test(error.message)
        ? 'Merchant campaign codes are not installed yet. Apply the documented merchant offer migrations.'
        : 'The campaign code could not be verified. Please try again.'
    }, { status: 503 });
  }
  if (!offers?.length || offers.length !== 1) {
    return NextResponse.json({ error: 'This campaign code is invalid, expired, or ambiguous.' }, { status: 400 });
  }
  const offer = offers[0];
  const { data: location, error: locationError } = await database.from('merchant_applications')
    .select('id,status')
    .eq('id', offer.application_id)
    .maybeSingle();
  if (locationError) {
    console.error('[MerchantOfferCode] Could not verify campaign merchant:', locationError);
    return NextResponse.json({ error: 'The campaign merchant could not be verified. Please try again.' }, { status: 503 });
  }
  if (!location || location.status !== 'approved') {
    return NextResponse.json({ error: 'This campaign is no longer available.' }, { status: 400 });
  }
  return NextResponse.json({ offer: { code, title: offer.title } }, {
    headers: { 'Cache-Control': 'private, no-store, max-age=0' }
  });
}
