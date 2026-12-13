import { NextResponse } from 'next/server';
import { isSameOriginRequest } from '@/lib/adminAccess.server';
import { getMarketMerchantContext } from '@/lib/marketMerchantAuth.server';
import {
  isWholesaleUuid,
  normalizeWholesalePriceListItems
} from '@/lib/wholesaleBuyers.mjs';

export const dynamic = 'force-dynamic';

function unavailable(error?: { code?: string; message?: string }) {
  if (error && !/mm_wholesale_|schema cache|does not exist/i.test(error.message || '')) {
    console.error('[WholesaleBuyers] Merchant operation failed:', error);
  }
  return NextResponse.json({
    error: error && /mm_wholesale_|schema cache|does not exist/i.test(error.message || '')
      ? 'Wholesale buyer accounts are not installed. Apply supabase/MIDNIGHT_MARKET_WHOLESALE_BUYERS_MIGRATION.sql.'
      : 'The wholesale buyer operation could not be completed.'
  }, { status: 503 });
}

export async function GET(request: Request) {
  const context = await getMarketMerchantContext(request);
  if ('response' in context) return context.response;

  const [accountsResult, productsResult, listsResult, requestsResult, auditResult] = await Promise.all([
    context.database.from('mm_wholesale_buyer_accounts')
      .select('id,user_id,business_name,contact_name,contact_email,status,created_at,reviewed_at')
      .eq('merchant_id', context.merchantId)
      .order('created_at', { ascending: false })
      .limit(200),
    context.database.from('mm_products')
      .select('id,name,slug,variants:mm_product_variants!inner(id,size,color,price_minor,currency,active)')
      .eq('merchant_id', context.merchantId)
      .eq('status', 'published')
      .order('name')
      .limit(500),
    context.database.from('mm_wholesale_price_lists')
      .select('id,buyer_account_id,status,updated_at,items:mm_wholesale_price_list_items(id,product_id,variant_id,price_minor,minimum_order_quantity)')
      .eq('merchant_id', context.merchantId),
    context.database.from('mm_wholesale_quote_requests')
      .select('id,buyer_account_id,buyer_user_id,buyer_note,status,merchant_response,created_at,responded_at,buyer:mm_wholesale_buyer_accounts!inner(business_name,contact_name,contact_email)')
      .eq('merchant_id', context.merchantId)
      .order('created_at', { ascending: false })
      .limit(100),
    context.database.from('mm_wholesale_audit_events')
      .select('id,actor_user_id,actor_email,action,resource_type,resource_id,details,created_at')
      .eq('merchant_id', context.merchantId)
      .order('created_at', { ascending: false })
      .limit(100)
  ]);
  const failed = accountsResult.error || productsResult.error || listsResult.error || requestsResult.error || auditResult.error;
  if (failed) return unavailable(failed);

  const requestIds = (requestsResult.data || []).map(request => request.id);
  const { data: requestItems, error: requestItemsError } = requestIds.length
    ? await context.database.from('mm_wholesale_quote_request_items')
      .select('request_id,product_name,variant_label,requested_quantity,minimum_order_quantity,private_price_minor')
      .eq('merchant_id', context.merchantId)
      .in('request_id', requestIds)
      .order('created_at')
    : { data: [], error: null };
  if (requestItemsError) return unavailable(requestItemsError);
  return NextResponse.json({
    merchant: { id: context.merchantId, slug: context.merchantSlug },
    buyers: accountsResult.data || [],
    products: (productsResult.data || []).map(product => ({
      ...product,
      variants: (product.variants || []).filter((variant: { active: boolean }) => variant.active)
    })),
    priceLists: listsResult.data || [],
    quoteRequests: (requestsResult.data || []).map(request => ({
      ...request,
      items: (requestItems || []).filter(item => item.request_id === request.id)
    })),
    auditEvents: auditResult.data || []
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  const context = await getMarketMerchantContext(request);
  if ('response' in context) return context.response;

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Send a valid wholesale buyer action.' }, { status: 400 });
  }

  if (body.action === 'review-buyer' && isWholesaleUuid(body.buyerAccountId)
    && ['approve', 'decline'].includes(String(body.decision))) {
    const { data, error } = await context.database.rpc('mm_review_wholesale_buyer_account', {
      p_merchant_id: context.merchantId,
      p_buyer_account_id: body.buyerAccountId,
      p_actor_user_id: context.user.id,
      p_actor_email: context.user.email || null,
      p_approve: body.decision === 'approve'
    });
    if (error) {
      if (/no longer pending/i.test(error.message)) return NextResponse.json({ error: error.message }, { status: 409 });
      if (/owner or manager/i.test(error.message)) return NextResponse.json({ error: error.message }, { status: 403 });
      return unavailable(error);
    }
    return NextResponse.json({ status: data }, { headers: { 'Cache-Control': 'no-store' } });
  }

  if (body.action === 'save-price-list' && isWholesaleUuid(body.buyerAccountId)) {
    const items = normalizeWholesalePriceListItems(body.items);
    if (!items) return NextResponse.json({
      error: 'Add 1–200 unique product variants with valid private prices and minimum order quantities.'
    }, { status: 400 });
    const { data, error } = await context.database.rpc('mm_save_wholesale_price_list', {
      p_merchant_id: context.merchantId,
      p_buyer_account_id: body.buyerAccountId,
      p_actor_user_id: context.user.id,
      p_actor_email: context.user.email || null,
      p_items: items
    });
    if (error) {
      if (/approved buyer account/i.test(error.message)) return NextResponse.json({ error: error.message }, { status: 409 });
      if (/owner or manager/i.test(error.message)) return NextResponse.json({ error: error.message }, { status: 403 });
      if (/published|check each|minimum order|between 1 and/i.test(error.message)) return NextResponse.json({ error: error.message }, { status: 400 });
      return unavailable(error);
    }
    return NextResponse.json({ priceListId: data }, { headers: { 'Cache-Control': 'no-store' } });
  }

  if (body.action === 'respond-to-quote' && isWholesaleUuid(body.requestId)
    && ['respond', 'decline'].includes(String(body.decision))) {
    const responseText = typeof body.response === 'string' ? body.response.trim() : '';
    if (responseText.length > 1000 || (body.decision === 'respond' && !responseText)) {
      return NextResponse.json({ error: 'Enter a response of up to 1000 characters.' }, { status: 400 });
    }
    const { data, error } = await context.database.rpc('mm_respond_to_wholesale_quote_request', {
      p_merchant_id: context.merchantId,
      p_request_id: body.requestId,
      p_actor_user_id: context.user.id,
      p_actor_email: context.user.email || null,
      p_action: body.decision,
      p_response: responseText
    });
    if (error) {
      if (/no longer awaiting/i.test(error.message)) return NextResponse.json({ error: error.message }, { status: 409 });
      if (/owner or manager/i.test(error.message)) return NextResponse.json({ error: error.message }, { status: 403 });
      if (/provide a quote response/i.test(error.message)) return NextResponse.json({ error: error.message }, { status: 400 });
      return unavailable(error);
    }
    return NextResponse.json({ status: data }, { headers: { 'Cache-Control': 'no-store' } });
  }

  return NextResponse.json({ error: 'Choose a supported wholesale buyer action.' }, { status: 400 });
}
