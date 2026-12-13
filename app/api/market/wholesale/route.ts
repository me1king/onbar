import { NextResponse } from 'next/server';
import { isSameOriginRequest } from '@/lib/adminAccess.server';
import { getWholesaleBuyerContext } from '@/lib/wholesaleBuyerAuth.server';
import {
  isWholesaleUuid,
  normalizeWholesaleBuyerDetails,
  normalizeWholesaleQuoteItems
} from '@/lib/wholesaleBuyers.mjs';

export const dynamic = 'force-dynamic';

function unavailable(error?: { code?: string; message?: string }) {
  if (error && !/mm_wholesale_|schema cache|does not exist/i.test(error.message || '')) {
    console.error('[WholesaleBuyers] Buyer operation failed:', error);
  }
  return NextResponse.json({
    error: error && /mm_wholesale_|schema cache|does not exist/i.test(error.message || '')
      ? 'Wholesale buyer accounts are not installed. Apply supabase/MIDNIGHT_MARKET_WHOLESALE_BUYERS_MIGRATION.sql.'
      : 'The wholesale buyer operation could not be completed.'
  }, { status: 503 });
}

function readMerchantSlug(request: Request) {
  return new URL(request.url).searchParams.get('merchant')?.trim().toLowerCase() || '';
}

export async function GET(request: Request) {
  const context = await getWholesaleBuyerContext(request);
  if ('response' in context) return context.response;
  const slug = readMerchantSlug(request);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 80) {
    return NextResponse.json({ error: 'Enter a valid Midnight Market merchant link.' }, { status: 400 });
  }
  const { data: merchant, error: merchantError } = await context.database
    .from('mm_merchants')
    .select('id,name,slug')
    .eq('slug', slug)
    .eq('status', 'approved')
    .maybeSingle();
  if (merchantError) return unavailable(merchantError);
  if (!merchant) return NextResponse.json({ error: 'No approved Midnight Market merchant was found for that link.' }, { status: 404 });

  const { data: buyer, error: buyerError } = await context.database
    .from('mm_wholesale_buyer_accounts')
    .select('id,business_name,contact_name,contact_email,status,created_at,reviewed_at')
    .eq('merchant_id', merchant.id)
    .eq('user_id', context.user.id)
    .maybeSingle();
  if (buyerError) return unavailable(buyerError);
  if (!buyer || buyer.status !== 'approved') {
    return NextResponse.json({
      merchant,
      buyerAccount: buyer || null,
      priceList: null,
      quoteRequests: []
    }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
  }

  const { data: priceList, error: listError } = await context.database
    .from('mm_wholesale_price_lists')
    .select('id,status,updated_at')
    .eq('merchant_id', merchant.id)
    .eq('buyer_account_id', buyer.id)
    .eq('status', 'active')
    .maybeSingle();
  if (listError) return unavailable(listError);
  const { data: listItems, error: listItemsError } = priceList
    ? await context.database.from('mm_wholesale_price_list_items')
      .select('id,product_id,variant_id,price_minor,minimum_order_quantity,product:mm_products!inner(name,slug,status),variant:mm_product_variants!inner(size,color,active)')
      .eq('merchant_id', merchant.id)
      .eq('price_list_id', priceList.id)
      .order('created_at')
    : { data: [], error: null };
  if (listItemsError) return unavailable(listItemsError);
  const { data: quoteRequests, error: requestsError } = await context.database
    .from('mm_wholesale_quote_requests')
    .select('id,buyer_note,status,merchant_response,created_at,responded_at,items:mm_wholesale_quote_request_items(product_name,variant_label,requested_quantity,minimum_order_quantity,private_price_minor)')
    .eq('merchant_id', merchant.id)
    .eq('buyer_account_id', buyer.id)
    .order('created_at', { ascending: false })
    .limit(100);
  if (requestsError) return unavailable(requestsError);
  const activeListItems = (listItems || []).filter(item => {
    const product = (item.product as unknown as { status: string } | { status: string }[] | null);
    const variant = (item.variant as unknown as { active: boolean } | { active: boolean }[] | null);
    const productRow = Array.isArray(product) ? product[0] : product;
    const variantRow = Array.isArray(variant) ? variant[0] : variant;
    return productRow?.status === 'published' && variantRow?.active === true;
  });
  return NextResponse.json({
    merchant,
    buyerAccount: buyer,
    priceList: priceList ? {
      ...priceList,
      items: activeListItems
    } : null,
    quoteRequests: quoteRequests || []
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  const context = await getWholesaleBuyerContext(request);
  if ('response' in context) return context.response;
  if (!context.user.email || !(context.user.email_confirmed_at || context.user.confirmed_at)) {
    return NextResponse.json({ error: 'A verified email address is required for a wholesale buyer account.' }, { status: 403 });
  }

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Send a valid wholesale buyer action.' }, { status: 400 });
  }

  if (body.action === 'request-access') {
    const slug = typeof body.merchantSlug === 'string' ? body.merchantSlug.trim().toLowerCase() : '';
    const details = normalizeWholesaleBuyerDetails(body);
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 80 || !details) {
      return NextResponse.json({ error: 'Enter a valid merchant link, business name and contact name.' }, { status: 400 });
    }
    const { data, error } = await context.database.rpc('mm_request_wholesale_buyer_access', {
      p_merchant_slug: slug,
      p_user_id: context.user.id,
      p_business_name: details.businessName,
      p_contact_name: details.contactName,
      p_contact_email: context.user.email.trim().toLowerCase()
    });
    if (error) {
      if (error.code === '23505') return NextResponse.json({ error: 'Your buyer account request has already been submitted for this merchant.' }, { status: 409 });
      if (/approved Midnight Market merchant/i.test(error.message)) return NextResponse.json({ error: error.message }, { status: 404 });
      if (/buyer business/i.test(error.message)) return NextResponse.json({ error: error.message }, { status: 400 });
      return unavailable(error);
    }
    return NextResponse.json({ buyerAccountId: data, status: 'pending' }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  }

  if (body.action === 'request-quote' && isWholesaleUuid(body.buyerAccountId)) {
    const items = normalizeWholesaleQuoteItems(body.items);
    const note = typeof body.note === 'string' ? body.note.trim() : '';
    if (!items || note.length > 1000) {
      return NextResponse.json({ error: 'Add 1–100 unique products and a note of 1000 characters or fewer.' }, { status: 400 });
    }
    const { data, error } = await context.database.rpc('mm_create_wholesale_quote_request', {
      p_buyer_account_id: body.buyerAccountId,
      p_buyer_user_id: context.user.id,
      p_buyer_note: note,
      p_items: items
    });
    if (error) {
      if (/approved buyer account|private price list/i.test(error.message)) return NextResponse.json({ error: error.message }, { status: 403 });
      if (/requested product|minimum order quantity|add 1/i.test(error.message)) return NextResponse.json({ error: error.message }, { status: 400 });
      return unavailable(error);
    }
    return NextResponse.json({ quoteRequestId: data, status: 'submitted' }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  }

  return NextResponse.json({ error: 'Choose a supported wholesale buyer action.' }, { status: 400 });
}
