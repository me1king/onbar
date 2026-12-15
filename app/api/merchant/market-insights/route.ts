import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isSameOriginRequest } from '@/lib/adminAccess.server';
import { getMarketMerchantContext } from '@/lib/marketMerchantAuth.server';
import { isMarketBehaviorUuid } from '@/lib/marketBehavior.mjs';
import { getMerchantPlanAccess } from '@/lib/merchantPlanAccess.server';

export const dynamic = 'force-dynamic';

function errorMessage(error: unknown) {
  return typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string'
    ? error.message
    : '';
}

function unavailable(error?: unknown) {
  const message = errorMessage(error);
  const migrationMissing = /mm_customer_product_visits|mm_product_interest_offers|mm_merchant_customer_interest_snapshot|mm_publish_product_interest_offer|mm_purge_customer_product_visits|schema cache|does not exist/i
    .test(message);
  if (error && !migrationMissing) console.error('[MarketInsights] Merchant operation failed:', error);
  return NextResponse.json({
    error: migrationMissing
      ? 'Market product insights are not installed. Apply MIDNIGHT_MARKET_CUSTOMER_INSIGHTS_MIGRATION.sql.'
      : 'Market product insights could not be loaded or saved.'
  }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
}

async function requireAdvancedInsights(context: {
  database: SupabaseClient;
  user: { id: string; email?: string | null; email_confirmed_at?: string | null; confirmed_at?: string | null };
}) {
  const { data: byUser, error: userError } = await context.database.from('merchant_applications')
    .select('id')
    .eq('account_user_id', context.user.id)
    .eq('status', 'approved')
    .limit(20);
  if (userError) {
    console.error('[MarketInsights] Could not resolve subscription-linked locations:', userError);
    return NextResponse.json({ error: 'Your Multi-location subscription could not be verified.' }, { status: 503 });
  }
  const email = context.user.email?.trim().toLowerCase();
  const emailConfirmed = Boolean(context.user.email_confirmed_at || context.user.confirmed_at);
  const { data: byEmail, error: emailError } = email && emailConfirmed
    ? await context.database.from('merchant_applications')
      .select('id')
      .eq('email', email)
      .eq('status', 'approved')
      .limit(20)
    : { data: [], error: null };
  if (emailError) {
    console.error('[MarketInsights] Could not resolve subscription-linked locations by email:', emailError);
    return NextResponse.json({ error: 'Your Multi-location subscription could not be verified.' }, { status: 503 });
  }

  const locations = [...new Map([...(byUser || []), ...(byEmail || [])].map(location => [location.id, location])).values()];
  try {
    const accesses = await Promise.all(locations.map(location => getMerchantPlanAccess(context.database, location.id)));
    if (accesses.some(access => access.features.advancedProductInsights)) return null;
  } catch (error) {
    console.error('[MarketInsights] Could not verify advanced insight plan access:', error);
    return NextResponse.json({ error: 'Your Multi-location subscription could not be verified.' }, { status: 503 });
  }
  return NextResponse.json({
    error: 'Detailed product-interest insights and personalized offers require an active Multi-location subscription linked to an approved OnBar business.'
  }, { status: 403 });
}

export async function GET(request: Request) {
  const context = await getMarketMerchantContext(request);
  if ('response' in context) return context.response;
  const accessResponse = await requireAdvancedInsights(context);
  if (accessResponse) return accessResponse;

  const { error: purgeError } = await context.database.rpc('mm_purge_customer_product_visits');
  if (purgeError) return unavailable(purgeError);

  const [snapshotResult, productsResult, offersResult] = await Promise.all([
    context.database.rpc('mm_merchant_customer_interest_snapshot', { p_merchant_id: context.merchantId }),
    context.database.from('mm_products')
      .select('id,name,slug,category_id,category:mm_categories(name),variants:mm_product_variants!inner(id,price_minor,active,inventory:mm_inventory(quantity_available,quantity_reserved))')
      .eq('merchant_id', context.merchantId)
      .eq('status', 'published')
      .eq('variants.active', true)
      .order('name')
      .limit(500),
    context.database.from('mm_product_interest_offers')
      .select('id,target_product_id,title,message,offer_code,expires_at,status,recipient_count,published_at,created_at,targetProduct:mm_products!inner(name,slug)')
      .eq('merchant_id', context.merchantId)
      .order('created_at', { ascending: false })
      .limit(100)
  ]);
  const failed = snapshotResult.error || productsResult.error || offersResult.error;
  if (failed) return unavailable(failed);

  const products = (productsResult.data || []).map(product => ({
    ...product,
    variants: (product.variants || []).filter(variant => {
      const inventory = Array.isArray(variant.inventory) ? variant.inventory[0] : variant.inventory;
      return variant.active
        && (inventory?.quantity_available || 0) > (inventory?.quantity_reserved || 0);
    })
  })).filter(product => product.variants.length > 0);

  return NextResponse.json({
    merchant: { id: context.merchantId, slug: context.merchantSlug },
    snapshot: snapshotResult.data,
    products,
    offers: offersResult.data || []
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  }
  const context = await getMarketMerchantContext(request);
  if ('response' in context) return context.response;
  const accessResponse = await requireAdvancedInsights(context);
  if (accessResponse) return accessResponse;

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Send a valid product offer action.' }, { status: 400 });
  }

  if (body.action === 'create-offer') {
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    const offerCode = typeof body.offerCode === 'string' ? body.offerCode.trim() : '';
    const expiresAt = typeof body.expiresAt === 'string' ? new Date(body.expiresAt) : null;
    const productId = body.productId;
    if (title.length < 3 || title.length > 120 || message.length < 10 || message.length > 500
      || offerCode.length > 40 || !isMarketBehaviorUuid(productId)
      || !expiresAt || Number.isNaN(expiresAt.getTime())
      || expiresAt.getTime() <= Date.now() || expiresAt.getTime() > Date.now() + 30 * 24 * 60 * 60 * 1000) {
      return NextResponse.json({ error: 'Check the title, message, product, optional offer code, and expiry (within 30 days).' }, { status: 400 });
    }

    const { data: product, error: productError } = await context.database.from('mm_products')
      .select('id')
      .eq('id', productId)
      .eq('merchant_id', context.merchantId)
      .eq('status', 'published')
      .maybeSingle();
    if (productError) return unavailable(productError);
    if (!product) return NextResponse.json({ error: 'Choose a published product owned by your shop.' }, { status: 400 });

    const { data, error } = await context.database.from('mm_product_interest_offers').insert({
      merchant_id: context.merchantId,
      target_product_id: product.id,
      created_by: context.user.id,
      title,
      message,
      offer_code: offerCode || null,
      expires_at: expiresAt.toISOString()
    }).select('id').single();
    if (error) return unavailable(error);
    return NextResponse.json({ offerId: data.id }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  }

  if (body.action === 'publish-offer' && isMarketBehaviorUuid(body.offerId)) {
    const { data, error } = await context.database.rpc('mm_publish_product_interest_offer', {
      p_user_id: context.user.id,
      p_merchant_id: context.merchantId,
      p_offer_id: body.offerId
    });
    if (error) {
      if (/draft product offer|offer expiry|published product|five eligible customers/i.test(error.message || '')) {
        return NextResponse.json({ error: error.message }, { status: 409 });
      }
      if (/owner or manager/i.test(error.message || '')) {
        return NextResponse.json({ error: error.message }, { status: 403 });
      }
      return unavailable(error);
    }
    return NextResponse.json({
      recipientCount: Number(data),
      message: 'Your in-app offer was sent to customers who opted in and recently viewed this product or similar items in its category and price range.'
    }, { headers: { 'Cache-Control': 'no-store' } });
  }

  return NextResponse.json({ error: 'Choose a supported product offer action.' }, { status: 400 });
}
