import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { isSameOriginRequest } from '@/lib/adminAccess.server';
import { parseMarketVisitFinish, parseMarketVisitStart } from '@/lib/marketBehavior.mjs';

export const dynamic = 'force-dynamic';

function getConfiguration() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const publicKey = (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )?.trim();
  return url && serviceKey && publicKey ? { url, serviceKey, publicKey } : null;
}

function missingMigration(error: unknown) {
  const message = typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string'
    ? error.message
    : '';
  return /mm_customer_product_visits|merchant_personalization|mm_purge_customer_product_visits|schema cache|does not exist/i.test(message);
}

function unavailable(error?: unknown) {
  if (error) console.error('[MarketCustomerInterest] Request failed:', error);
  return NextResponse.json({
    error: !error || missingMigration(error)
      ? 'Customer product insights are not installed. Apply MIDNIGHT_MARKET_CUSTOMER_INSIGHTS_MIGRATION.sql.'
      : 'The product interest could not be recorded.'
  }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  }
  const configuration = getConfiguration();
  if (!configuration) return unavailable();

  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return NextResponse.json({ tracking: false }, { status: 200, headers: { 'Cache-Control': 'no-store' } });

  const auth = createClient(configuration.url, configuration.publicKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  const { data: authData, error: authError } = await auth.auth.getUser(token);
  if (authError || !authData.user) {
    return NextResponse.json({ tracking: false }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
  }

  const database = createClient(configuration.url, configuration.serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Send a valid product interest action.' }, { status: 400 });
  }
  const start = parseMarketVisitStart(body);
  const finish = parseMarketVisitFinish(body);
  if (!start && !finish) {
    return NextResponse.json({ error: 'Check the product interest details.' }, { status: 400 });
  }

  const { data: consent, error: consentError } = await database
    .from('user_consent')
    .select('analytics,merchant_personalization')
    .eq('user_id', authData.user.id)
    .maybeSingle();
  if (consentError) return unavailable(consentError);
  if (consent?.analytics !== true || consent.merchant_personalization !== true) {
    return NextResponse.json({ tracking: false }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
  }

  if (start) {
    const [{ data: merchant, error: merchantError }, { data: product, error: productError }] = await Promise.all([
      database.from('mm_merchants')
        .select('id')
        .eq('slug', start.merchantSlug)
        .eq('status', 'approved')
        .maybeSingle(),
      database.from('mm_products')
        .select('id,merchant_id,status')
        .eq('id', start.productId)
        .eq('status', 'published')
        .maybeSingle()
    ]);
    if (merchantError || productError) return unavailable(merchantError || productError);
    if (!merchant || !product || product.merchant_id !== merchant.id) {
      return NextResponse.json({ error: 'This published product is not available from that shop.' }, { status: 404 });
    }

    const { data: variant, error: variantError } = await database
      .from('mm_product_variants')
      .select('id,price_minor')
      .eq('id', start.variantId)
      .eq('product_id', product.id)
      .eq('active', true)
      .maybeSingle();
    if (variantError) return unavailable(variantError);
    if (!variant) return NextResponse.json({ error: 'Choose an available product variant.' }, { status: 404 });

    const { error: purgeError } = await database.rpc('mm_purge_customer_product_visits');
    if (purgeError) return unavailable(purgeError);

    const { error } = await database.from('mm_customer_product_visits').upsert({
      user_id: authData.user.id,
      merchant_id: merchant.id,
      product_id: product.id,
      variant_id: variant.id,
      visit_key: start.visitKey,
      price_minor: variant.price_minor
    }, { onConflict: 'user_id,visit_key', ignoreDuplicates: true });
    if (error) return unavailable(error);
    return NextResponse.json({ tracking: true }, { headers: { 'Cache-Control': 'no-store' } });
  }

  const [{ data: merchant, error: merchantError }, { data: product, error: productError }] = await Promise.all([
    database.from('mm_merchants').select('id').eq('slug', finish!.merchantSlug).eq('status', 'approved').maybeSingle(),
    database.from('mm_products').select('id,merchant_id').eq('id', finish!.productId).maybeSingle()
  ]);
  if (merchantError || productError) return unavailable(merchantError || productError);
  if (!merchant || !product || product.merchant_id !== merchant.id) {
    return NextResponse.json({ error: 'This product visit could not be matched to that shop.' }, { status: 404 });
  }

  const { data: visit, error } = await database.from('mm_customer_product_visits')
    .update({
      max_scroll_pct: finish!.maxScrollPercent,
      active_time_ms: finish!.activeTimeMs
    })
    .eq('user_id', authData.user.id)
    .eq('merchant_id', merchant.id)
    .eq('product_id', product.id)
    .eq('variant_id', finish!.variantId)
    .eq('visit_key', finish!.visitKey)
    .select('id')
    .maybeSingle();
  if (error) return unavailable(error);
  if (!visit) return NextResponse.json({ tracking: false }, { headers: { 'Cache-Control': 'no-store' } });
  return NextResponse.json({ tracking: true }, { headers: { 'Cache-Control': 'no-store' } });
}
