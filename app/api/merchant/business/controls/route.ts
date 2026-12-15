import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getMerchantPlanAccess } from '@/lib/merchantPlanAccess.server';
import {
  parseBusinessControlDecision,
  parseBusinessControlRequest,
  parseBusinessStockTransfer
} from '@/lib/merchantBusinessControls.mjs';

export const dynamic = 'force-dynamic';

function getConfiguration() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const publicKey = (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)?.trim();
  return url && serviceKey && publicKey ? { url, serviceKey, publicKey } : null;
}

async function getOwner(request: Request) {
  const config = getConfiguration();
  if (!config) return { response: NextResponse.json({ error: 'Business controls are not configured.' }, { status: 503 }) };
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return { response: NextResponse.json({ error: 'Sign in to manage business controls.' }, { status: 401 }) };
  const auth = createClient(config.url, config.publicKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data, error } = await auth.auth.getUser(token);
  if (error || !data.user) return { response: NextResponse.json({ error: 'Your sign-in session is invalid.' }, { status: 401 }) };
  if (!data.user.email || !data.user.email_confirmed_at) {
    return { response: NextResponse.json({ error: 'Verify your account email before managing business controls.' }, { status: 403 }) };
  }
  const database = createClient(config.url, config.serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: business, error: businessError } = await database.from('merchant_businesses')
    .select('id,business_name')
    .eq('owner_user_id', data.user.id)
    .maybeSingle();
  if (businessError) return { response: unavailable(businessError) };
  if (!business) return { response: NextResponse.json({ error: 'Register your approved business location first.' }, { status: 403 }) };
  const { data: locations, error: locationsError } = await database.from('merchant_applications')
    .select('id,business_name,trading_name,status,offered_goods_pricing')
    .eq('business_id', business.id)
    .eq('status', 'approved')
    .order('created_at', { ascending: true })
    .limit(100);
  if (locationsError) return { response: unavailable(locationsError) };
  if (!locations?.length) return { response: NextResponse.json({ error: 'This business has no approved locations.' }, { status: 409 }) };
  try {
    const access = await Promise.all(locations.map(location => getMerchantPlanAccess(database, location.id)));
    if (!access.some(plan => plan.features.multiLocation)) {
      return { response: NextResponse.json({
        error: 'An active Multi-location subscription is required for stock transfers and shared controls.'
      }, { status: 403 }) };
    }
  } catch (error) {
    console.error('[MerchantBusinessControls] Could not verify subscription access:', error);
    return { response: unavailable(error) };
  }
  return { database, user: data.user, business, locations };
}

function unavailable(error: unknown) {
  console.error('[MerchantBusinessControls] Operation failed:', error);
  return NextResponse.json({
    error: 'Multi-location controls are unavailable. Apply supabase/MERCHANT_MULTI_LOCATION_CONTROLS_MIGRATION.sql and its documented prerequisites.'
  }, { status: 503 });
}

function responseForRpcError(error: { message?: string; code?: string }) {
  const message = error.message || '';
  if (error.code === '42501' || /not owned by the signed-in user/i.test(message)) {
    return NextResponse.json({ error: 'This business account is not owned by the signed-in user.' }, { status: 403 });
  }
  if (/not approved|approved at the destination|destination before|not enough available|already waiting|no longer pending|valid quantity|valid shared price|valid whole-number stock target|two different approved/i.test(message)) {
    return NextResponse.json({ error: message }, { status: 409 });
  }
  if (/merchant_business_stock_transfers|merchant_business_control_requests|merchant_business_product_controls|transfer_merchant_business_stock|request_merchant_business_control|review_merchant_business_control|schema cache/i.test(message)) {
    return unavailable(error);
  }
  console.error('[MerchantBusinessControls] Database rejected operation:', error);
  return NextResponse.json({ error: 'The business control could not be saved.' }, { status: 503 });
}

async function readJson(request: Request) {
  try {
    const body: unknown = await request.json();
    return body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

export async function GET(request: Request) {
  const owner = await getOwner(request);
  if ('response' in owner) return owner.response;
  const locationIds = owner.locations.map(location => location.id);
  const [stockResult, transfersResult, requestsResult, controlsResult] = await Promise.all([
    owner.database.from('merchant_product_stock_summary')
      .select('application_id,product_id,available_quantity,updated_at')
      .in('application_id', locationIds),
    owner.database.from('merchant_business_stock_transfers')
      .select('id,source_application_id,destination_application_id,product_id,quantity,created_at')
      .eq('business_id', owner.business.id)
      .order('created_at', { ascending: false }).limit(100),
    owner.database.from('merchant_business_control_requests')
      .select('id,product_id,control_type,proposed_value,status,created_at,reviewed_at')
      .eq('business_id', owner.business.id)
      .order('created_at', { ascending: false }).limit(100),
    owner.database.from('merchant_business_product_controls')
      .select('product_id,shared_price,stock_target,updated_at')
      .eq('business_id', owner.business.id)
  ]);
  const queryError = stockResult.error || transfersResult.error || requestsResult.error || controlsResult.error;
  if (queryError) return unavailable(queryError);
  const productIds = [...new Set([
    ...(stockResult.data || []).map(row => Number(row.product_id)),
    ...(transfersResult.data || []).map(row => Number(row.product_id)),
    ...(requestsResult.data || []).map(row => Number(row.product_id)),
    ...(controlsResult.data || []).map(row => Number(row.product_id)),
    ...owner.locations.flatMap(location => Array.isArray(location.offered_goods_pricing)
      ? location.offered_goods_pricing.map((offer: { product_id?: unknown }) => Number(offer.product_id))
      : [])
  ].filter(id => Number.isSafeInteger(id) && id > 0))];
  const { data: products, error: productsError } = productIds.length
    ? await owner.database.from('products').select('id,name').in('id', productIds)
    : { data: [], error: null };
  if (productsError) return unavailable(productsError);
  return NextResponse.json({
    business: owner.business,
    locations: owner.locations.map(location => ({
      id: location.id,
      name: location.trading_name || location.business_name,
      approvedProductIds: Array.isArray(location.offered_goods_pricing)
        ? location.offered_goods_pricing.map((offer: { product_id?: unknown }) => Number(offer.product_id))
          .filter((id: number) => Number.isSafeInteger(id) && id > 0)
        : []
    })),
    products: products || [],
    stock: stockResult.data || [],
    transfers: transfersResult.data || [],
    requests: requestsResult.data || [],
    controls: controlsResult.data || []
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}

export async function POST(request: Request) {
  const owner = await getOwner(request);
  if ('response' in owner) return owner.response;
  const body = await readJson(request);
  if (!body) return NextResponse.json({ error: 'Send a valid business control action.' }, { status: 400 });
  if (body.action === 'transfer') {
    const transfer = parseBusinessStockTransfer(body);
    if (!transfer) return NextResponse.json({ error: 'Choose different branches, a valid product, and a quantity from 1 to 1,000,000.' }, { status: 400 });
    const { data, error } = await owner.database.rpc('transfer_merchant_business_stock', {
      p_owner_user_id: owner.user.id,
      p_business_id: owner.business.id,
      p_source_application_id: transfer.sourceApplicationId,
      p_destination_application_id: transfer.destinationApplicationId,
      p_product_id: transfer.productId,
      p_quantity: transfer.quantity
    });
    if (error) return responseForRpcError(error);
    return NextResponse.json({ transfer: data }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  }
  if (body.action === 'request-control') {
    const control = parseBusinessControlRequest(body);
    if (!control) return NextResponse.json({ error: 'Choose a valid price or whole-number stock target.' }, { status: 400 });
    const { data, error } = await owner.database.rpc('request_merchant_business_control', {
      p_owner_user_id: owner.user.id,
      p_business_id: owner.business.id,
      p_product_id: control.productId,
      p_control_type: control.controlType,
      p_proposed_value: control.value
    });
    if (error) return responseForRpcError(error);
    return NextResponse.json({ requestId: data, status: 'pending' }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  }
  return NextResponse.json({ error: 'Choose a stock transfer or control proposal action.' }, { status: 400 });
}

export async function PATCH(request: Request) {
  const owner = await getOwner(request);
  if ('response' in owner) return owner.response;
  const body = await readJson(request);
  const decision = parseBusinessControlDecision(body);
  if (!decision) return NextResponse.json({ error: 'Choose a valid pending control and explicitly approve or reject it.' }, { status: 400 });
  const { data, error } = await owner.database.rpc('review_merchant_business_control', {
    p_owner_user_id: owner.user.id,
    p_business_id: owner.business.id,
    p_request_id: decision.requestId,
    p_decision: decision.decision
  });
  if (error) return responseForRpcError(error);
  return NextResponse.json({ review: data }, { headers: { 'Cache-Control': 'no-store' } });
}
