import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import {
  findMerchantStaffMembership,
  verifyMerchantStaffPin,
  type MerchantStaffMembership
} from '@/lib/merchantStaff.server';

export const dynamic = 'force-dynamic';

type Offer = Record<string, unknown> & { product_id?: unknown };

function isUuid(value: unknown): value is string {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function getOfferPrice(offer: Offer, size: string | null): number | null {
  const variantPrices = offer.variant_prices && typeof offer.variant_prices === 'object'
    ? offer.variant_prices as Record<string, unknown>
    : {};
  const variantPrice = size ? Number(variantPrices[size]) : Number.NaN;
  const price = Number.isFinite(variantPrice)
    ? variantPrice
    : Number(offer.selling_price ?? offer.price);
  return Number.isFinite(price) && price >= 0 ? price : null;
}

function asOfferList(value: unknown): Offer[] {
  return Array.isArray(value) ? value.filter(item => item && typeof item === 'object') as Offer[] : [];
}

async function getAccess(request: Request, applicationId: unknown) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const publicKey = (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )?.trim();
  if (!url || !serviceKey || !publicKey) {
    return { error: NextResponse.json({ error: 'Merchant substitutions are temporarily unavailable.' }, { status: 503 }) };
  }
  if (!isUuid(applicationId)) {
    return { error: NextResponse.json({ error: 'Choose a valid merchant business.' }, { status: 400 }) };
  }
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return { error: NextResponse.json({ error: 'Sign in to manage substitutions.' }, { status: 401 }) };

  const options = { auth: { autoRefreshToken: false, persistSession: false } };
  const auth = createClient(url, publicKey, options);
  const { data: { user }, error: authError } = await auth.auth.getUser(token);
  if (authError || !user || (!user.email_confirmed_at && !user.phone_confirmed_at)) {
    return { error: NextResponse.json({ error: 'Your sign-in has expired.' }, { status: 401 }) };
  }

  const database = createClient(url, serviceKey, options);
  const { data: application, error: applicationError } = await database
    .from('merchant_applications')
    .select('id, account_user_id, email, business_name, status, offered_goods_pricing')
    .eq('id', applicationId)
    .maybeSingle();
  if (applicationError) {
    console.error('[MerchantSubstitutions] Could not load merchant application:', applicationError);
    return { error: NextResponse.json({ error: 'Merchant business access could not be verified.' }, { status: 503 }) };
  }
  if (!application) return { error: NextResponse.json({ error: 'Merchant business not found.' }, { status: 404 }) };

  const email = user.email && user.email_confirmed_at ? user.email.trim().toLowerCase() : null;
  let role: 'owner' | 'manager' | 'cashier' | null = null;
  let membership: MerchantStaffMembership | null = null;
  if (application.account_user_id === user.id || (email && application.email?.toLowerCase() === email)) {
    role = 'owner';
  } else {
    try {
      membership = await findMerchantStaffMembership(database, applicationId, user.id, email);
      if (membership && ['manager', 'cashier'].includes(String(membership.role))) {
        role = membership.role as 'manager' | 'cashier';
      }
    } catch (error) {
      console.error('[MerchantSubstitutions] Could not verify merchant staff membership:', error);
      return { error: NextResponse.json({ error: 'Merchant staff access could not be verified.' }, { status: 503 }) };
    }
  }
  if (!role) return { error: NextResponse.json({ error: 'You do not have access to this merchant business.' }, { status: 403 }) };
  return { database, application, user, role, membership };
}

async function checkManagerPin(
  database: SupabaseClient,
  applicationId: string,
  userId: string,
  role: 'owner' | 'manager' | 'cashier',
  membership: MerchantStaffMembership | null,
  pin: unknown
) {
  if (role === 'owner') return null;
  if (role !== 'manager') return NextResponse.json({ error: 'Only an owner or manager can manage substitutions.' }, { status: 403 });
  if (typeof pin !== 'string' || !membership) {
    return NextResponse.json({ error: 'Enter your merchant PIN to manage this substitution.' }, { status: 403 });
  }
  try {
    const verification = await verifyMerchantStaffPin(database, applicationId, userId, pin);
    if (!verification.ok) {
      return NextResponse.json({
        error: verification.lockedUntil
          ? `Merchant PIN entry is locked until ${verification.lockedUntil}.`
          : 'The merchant PIN is incorrect.'
      }, { status: 403 });
    }
  } catch (error) {
    console.error('[MerchantSubstitutions] Could not verify manager PIN:', error);
    return NextResponse.json({ error: 'Manager authorization could not be verified.' }, { status: 503 });
  }
  return null;
}

async function getOfferData(database: SupabaseClient, applicationId: string, offeredGoods: Offer[]) {
  const productIds = [...new Set(offeredGoods.map(offer => Number(offer.product_id)).filter(Number.isSafeInteger))];
  if (!productIds.length) return { offers: [], error: null };
  const [{ data: products, error: productError }, { data: stock, error: stockError }] = await Promise.all([
    database.from('products').select('id, name').in('id', productIds),
    database.from('merchant_product_stock_summary')
      .select('product_id, available_quantity')
      .eq('application_id', applicationId)
      .in('product_id', productIds)
  ]);
  if (productError || stockError) return { offers: [], error: productError || stockError };
  const names = new Map((products || []).map(product => [Number(product.id), product.name]));
  const available = new Map((stock || []).map(row => [Number(row.product_id), Number(row.available_quantity) || 0]));
  return {
    offers: offeredGoods.map(offer => {
      const productId = Number(offer.product_id);
      return {
        productId,
        name: names.get(productId) || `Product ${productId}`,
        available: available.get(productId) || 0,
        offer
      };
    }),
    error: null
  };
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const access = await getAccess(request, url.searchParams.get('applicationId'));
  if (access.error) return access.error;
  const { database, application } = access;
  const applicationId = String(application.id);
  const offers = asOfferList(application.offered_goods_pricing);
  const { offers: stockOffers, error: offerError } = await getOfferData(database, applicationId, offers);
  if (offerError) {
    console.error('[MerchantSubstitutions] Could not load merchant products:', offerError);
    return NextResponse.json({ error: 'Merchant products could not be loaded.' }, { status: 503 });
  }

  const [
    { data: proposals, error: proposalError },
    { data: batches, error: batchError },
    { data: rules, error: rulesError }
  ] = await Promise.all([
    database.from('merchant_substitution_proposals')
      .select('id, order_id, order_item_id, original_product_name, replacement_product_name, quantity, unit_price, status, created_at, expires_at, responded_at, applied_at')
      .eq('application_id', applicationId)
      .order('created_at', { ascending: false })
      .limit(100),
    database.from('merchant_product_batches')
      .select('id')
      .eq('application_id', applicationId)
      .limit(1000),
    database.from('merchant_substitution_rules')
      .select('id, original_product_id, replacement_product_id, created_by, created_at, updated_at')
      .eq('application_id', applicationId)
      .order('created_at', { ascending: true })
  ]);
  if (proposalError || batchError || rulesError) {
    console.error('[MerchantSubstitutions] Could not load substitution workspace:', proposalError || batchError || rulesError);
    return NextResponse.json({ error: 'Substitution workspace could not be loaded.' }, { status: 503 });
  }

  const rulesByOriginal = new Map((rules || []).map(rule => [Number(rule.original_product_id), rule]));
  const ruleProducts = stockOffers.map(product => ({
    productId: product.productId,
    name: product.name,
    available: product.available
  }));
  const batchIds = (batches || []).map(batch => batch.id);
  if (!batchIds.length) return NextResponse.json({
    role: access.role, proposals: proposals || [], items: [], issues: [], rules: rules || [], ruleProducts
  }, { headers: { 'Cache-Control': 'no-store' } });

  const { data: traces, error: traceError } = await database
    .from('merchant_order_item_trace')
    .select('order_item_id, batch_id, quantity')
    .in('batch_id', batchIds);
  if (traceError) {
    console.error('[MerchantSubstitutions] Could not load merchant order traces:', traceError);
    return NextResponse.json({ error: 'Eligible order items could not be loaded.' }, { status: 503 });
  }
  const itemIds = [...new Set((traces || []).map(trace => Number(trace.order_item_id)))];
  if (!itemIds.length) return NextResponse.json({
    role: access.role, proposals: proposals || [], items: [], issues: [], rules: rules || [], ruleProducts
  }, { headers: { 'Cache-Control': 'no-store' } });

  const [{ data: items, error: itemError }, { data: allTraces, error: allTraceError }] = await Promise.all([
    database.from('order_items').select('id, order_id, product_id, quantity, unit_price, size').in('id', itemIds),
    database.from('merchant_order_item_trace').select('order_item_id, batch_id, quantity').in('order_item_id', itemIds)
  ]);
  if (itemError || allTraceError) {
    console.error('[MerchantSubstitutions] Could not load order items:', itemError || allTraceError);
    return NextResponse.json({ error: 'Eligible order items could not be loaded.' }, { status: 503 });
  }
  const orderIds = [...new Set((items || []).map(item => Number(item.order_id)))];
  const allBatchIds = [...new Set((allTraces || []).map(trace => trace.batch_id))];
  const [{ data: orders, error: orderError }, { data: allBatches, error: allBatchError }] = await Promise.all([
    database.from('orders').select('id, status, user_id').in('id', orderIds),
    database.from('merchant_product_batches').select('id, application_id').in('id', allBatchIds)
  ]);
  if (orderError || allBatchError) {
    console.error('[MerchantSubstitutions] Could not verify order allocations:', orderError || allBatchError);
    return NextResponse.json({ error: 'Eligible order allocations could not be verified.' }, { status: 503 });
  }
  const { data: customerIssues, error: customerIssueError } = await database
    .from('customer_order_complaints')
    .select('id, order_id, order_item_id, category, description, created_at')
    .in('order_id', orderIds);
  if (customerIssueError) {
    console.error('[MerchantSubstitutions] Could not load customer issues:', customerIssueError);
    return NextResponse.json({ error: 'Customer issue reports could not be loaded.' }, { status: 503 });
  }
  const issueIds = (customerIssues || []).map(issue => issue.id);
  const { data: issueCases, error: issueCaseError } = issueIds.length
    ? await database.from('customer_order_issue_cases')
      .select('complaint_id, status, assigned_to, resolution_note, updated_at')
      .in('complaint_id', issueIds)
    : { data: [], error: null };
  if (issueCaseError) {
    console.error('[MerchantSubstitutions] Could not load customer issue status:', issueCaseError);
    return NextResponse.json({ error: 'Customer issue status could not be loaded.' }, { status: 503 });
  }
  const issueCaseById = new Map((issueCases || []).map(issueCase => [issueCase.complaint_id, issueCase]));
  const merchantItemIds = new Set((traces || []).map(trace => Number(trace.order_item_id)));
  const issues = (customerIssues || [])
    .filter(issue => issue.order_item_id === null || merchantItemIds.has(Number(issue.order_item_id)))
    .map(issue => ({
    ...issue,
    progress: issueCaseById.get(issue.id) || null
    }));
  const returnedQuery = await database.from('merchant_inventory_movements')
    .select('order_item_id, batch_id, quantity_delta')
    .in('order_item_id', itemIds)
    .eq('movement_type', 'returned')
    .eq('note', 'Returned for offline merchant redistribution');
  if (returnedQuery.error) {
    console.error('[MerchantSubstitutions] Could not verify returned stock:', returnedQuery.error);
    return NextResponse.json({ error: 'Eligible order allocations could not be verified.' }, { status: 503 });
  }

  const applicationByBatch = new Map((allBatches || []).map(batch => [batch.id, batch.application_id]));
  const returnedByTrace = new Map<string, number>();
  for (const movement of returnedQuery.data || []) {
    const key = `${movement.order_item_id}:${movement.batch_id}`;
    returnedByTrace.set(key, (returnedByTrace.get(key) || 0) + Number(movement.quantity_delta));
  }
  const orderById = new Map((orders || []).map(order => [Number(order.id), order]));
  const totalByItem = new Map<number, number>();
  const merchantByItem = new Map<number, number>();
  for (const trace of allTraces || []) {
    const itemId = Number(trace.order_item_id);
    const returned = returnedByTrace.get(`${itemId}:${trace.batch_id}`) || 0;
    const active = Math.max(0, Number(trace.quantity) - returned);
    totalByItem.set(itemId, (totalByItem.get(itemId) || 0) + active);
    if (applicationByBatch.get(trace.batch_id) === applicationId) {
      merchantByItem.set(itemId, (merchantByItem.get(itemId) || 0) + active);
    }
  }

  const eligibleItems = (items || []).flatMap(item => {
    const itemId = Number(item.id);
    const order = orderById.get(Number(item.order_id));
    const quantity = Number(item.quantity) || 0;
    if (!order?.user_id
      || !['paid', 'pending', 'placed', 'confirmed'].includes(String(order.status).toLowerCase())
      || !quantity
      || totalByItem.get(itemId) !== quantity
      || merchantByItem.get(itemId) !== quantity) return [];
    const replacementProducts = stockOffers.filter(product => {
      if (product.available < quantity) return false;
      if (product.productId === Number(item.product_id) || product.available < quantity) return false;
      const offer = offers.find(candidate => Number(candidate.product_id) === product.productId);
      const price = offer ? getOfferPrice(offer, item.size ?? null) : null;
      return price !== null && Math.abs(price - Number(item.unit_price)) < 0.005;
    }).map(product => ({ productId: product.productId, name: product.name, available: product.available }));
    if (!replacementProducts.length) return [];
    return [{
      orderId: Number(item.order_id),
      orderItemId: itemId,
      productId: Number(item.product_id),
      productName: `Product ${Number(item.product_id)}`,
      quantity,
      unitPrice: Number(item.unit_price),
      size: item.size ?? null,
      recommendedReplacementProductId: Number(rulesByOriginal.get(Number(item.product_id))?.replacement_product_id) || null,
      replacementProducts
    }];
  });
  const sourceProductIds = [...new Set(eligibleItems.map(item => item.productId))];
  if (sourceProductIds.length) {
    const { data: products, error: productsError } = await database.from('products').select('id, name').in('id', sourceProductIds);
    if (productsError) {
      console.error('[MerchantSubstitutions] Could not load original product names:', productsError);
      return NextResponse.json({ error: 'Eligible order item details could not be loaded.' }, { status: 503 });
    }
    const productNames = new Map((products || []).map(product => [Number(product.id), product.name]));
    for (const item of eligibleItems) item.productName = productNames.get(item.productId) || item.productName;
  }

  return NextResponse.json({
    role: access.role,
    proposals: proposals || [],
    items: eligibleItems,
    issues,
    rules: rules || [],
    ruleProducts
  }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json({ error: 'Substitution details must be a JSON object.' }, { status: 400 });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Substitution details must be valid JSON.' }, { status: 400 });
  }

  const access = await getAccess(request, body.applicationId);
  if (access.error) return access.error;
  const { database, application, user, role, membership } = access;
  const pinError = await checkManagerPin(database, application.id, user.id, role, membership, body.pin);
  if (pinError) return pinError;
  if (application.status !== 'approved') {
    return NextResponse.json({ error: 'Only approved merchants can manage substitutions.' }, { status: 403 });
  }

  if (body.action === 'save_rule') {
    const originalProductId = Number(body.originalProductId);
    const replacementProductId = Number(body.replacementProductId);
    if (!Number.isSafeInteger(originalProductId) || originalProductId < 1
      || !Number.isSafeInteger(replacementProductId) || replacementProductId < 1
      || originalProductId === replacementProductId) {
      return NextResponse.json({ error: 'Choose two different merchant products for this rule.' }, { status: 400 });
    }
    const offers = asOfferList(application.offered_goods_pricing);
    const offeredIds = new Set(offers.map(offer => Number(offer.product_id)));
    if (!offeredIds.has(originalProductId) || !offeredIds.has(replacementProductId)) {
      return NextResponse.json({ error: 'Both products must be currently offered by this merchant.' }, { status: 409 });
    }
    const { error } = await database.from('merchant_substitution_rules').upsert({
      application_id: application.id,
      original_product_id: originalProductId,
      replacement_product_id: replacementProductId,
      created_by: user.id,
      updated_at: new Date().toISOString()
    }, { onConflict: 'application_id,original_product_id' });
    if (error) {
      console.error('[MerchantSubstitutions] Could not save substitution rule:', error);
      return NextResponse.json({ error: 'The substitution rule could not be saved.' }, { status: 503 });
    }
    return NextResponse.json({ saved: true });
  }

  if (body.action === 'delete_rule') {
    if (!isUuid(body.ruleId)) return NextResponse.json({ error: 'Choose a valid substitution rule.' }, { status: 400 });
    const { error } = await database.from('merchant_substitution_rules')
      .delete()
      .eq('id', body.ruleId)
      .eq('application_id', application.id);
    if (error) {
      console.error('[MerchantSubstitutions] Could not delete substitution rule:', error);
      return NextResponse.json({ error: 'The substitution rule could not be deleted.' }, { status: 503 });
    }
    return NextResponse.json({ deleted: true });
  }

  if (body.action === 'reply_issue') {
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    if (!isUuid(body.complaintId) || message.length < 10 || message.length > 2000) {
      return NextResponse.json({ error: 'Choose an issue and write a response between 10 and 2,000 characters.' }, { status: 400 });
    }
    const { data, error } = await database.rpc('merchant_respond_to_customer_order_issue', {
      p_complaint_id: body.complaintId,
      p_application_id: application.id,
      p_actor: user.id,
      p_message: message
    });
    if (error) {
      console.error('[MerchantSubstitutions] Could not respond to customer issue:', error);
      return NextResponse.json({ error: 'Your response could not be saved. Confirm that the issue belongs to this business.' }, { status: 409 });
    }
    return NextResponse.json({ status: data });
  }

  if (body.action === 'apply') {
    if (!isUuid(body.proposalId)) return NextResponse.json({ error: 'Choose a valid approved substitution.' }, { status: 400 });
    const { data, error } = await database.rpc('apply_merchant_substitution', {
      p_proposal_id: body.proposalId,
      p_application_id: application.id,
      p_actor: user.id
    });
    if (error) {
      console.error('[MerchantSubstitutions] Could not apply approved substitution:', error);
      return NextResponse.json({ error: error.message || 'The approved substitution could not be applied.' }, { status: 409 });
    }
    return NextResponse.json({ status: data });
  }

  if (body.action !== 'propose') return NextResponse.json({ error: 'Choose a supported substitution action.' }, { status: 400 });
  const orderItemId = Number(body.orderItemId);
  const replacementProductId = Number(body.replacementProductId);
  if (!Number.isSafeInteger(orderItemId) || orderItemId < 1
    || !Number.isSafeInteger(replacementProductId) || replacementProductId < 1) {
    return NextResponse.json({ error: 'Choose a valid order item and replacement.' }, { status: 400 });
  }

  const { data: item, error: itemError } = await database.from('order_items')
    .select('id, order_id, product_id, quantity, unit_price, size')
    .eq('id', orderItemId)
    .maybeSingle();
  if (itemError) {
    console.error('[MerchantSubstitutions] Could not load order item:', itemError);
    return NextResponse.json({ error: 'Order item could not be verified.' }, { status: 503 });
  }
  if (!item || item.product_id === null || Number(item.product_id) === replacementProductId) {
    return NextResponse.json({ error: 'Choose a different product from this merchant.' }, { status: 400 });
  }
  const { data: order, error: orderError } = await database.from('orders')
    .select('id, user_id, status')
    .eq('id', item.order_id)
    .maybeSingle();
  if (orderError) {
    console.error('[MerchantSubstitutions] Could not verify order:', orderError);
    return NextResponse.json({ error: 'Order eligibility could not be verified.' }, { status: 503 });
  }
  if (!order || !order.user_id) {
    return NextResponse.json({ error: 'Customer approval is only available for orders linked to a customer account.' }, { status: 409 });
  }
  if (!['paid', 'pending', 'placed', 'confirmed'].includes(String(order.status).toLowerCase())) {
    return NextResponse.json({ error: 'Only active, undelivered orders can receive a substitution proposal.' }, { status: 409 });
  }

  const { data: traces, error: traceError } = await database.from('merchant_order_item_trace')
    .select('batch_id, quantity')
    .eq('order_item_id', orderItemId);
  if (traceError) {
    console.error('[MerchantSubstitutions] Could not verify item allocation:', traceError);
    return NextResponse.json({ error: 'Order allocation could not be verified.' }, { status: 503 });
  }
  const traceBatchIds = [...new Set((traces || []).map(trace => trace.batch_id))];
  if (!traceBatchIds.length) return NextResponse.json({ error: 'This order item is not allocated to a merchant.' }, { status: 409 });
  const { data: tracedBatches, error: batchError } = await database.from('merchant_product_batches')
    .select('id, application_id')
    .in('id', traceBatchIds);
  if (batchError) {
    console.error('[MerchantSubstitutions] Could not verify item merchant:', batchError);
    return NextResponse.json({ error: 'Order allocation could not be verified.' }, { status: 503 });
  }
  const { data: returnedRows, error: returnedError } = await database.from('merchant_inventory_movements')
    .select('batch_id, quantity_delta')
    .in('batch_id', traceBatchIds)
    .eq('order_item_id', orderItemId)
    .eq('movement_type', 'returned')
    .eq('note', 'Returned for offline merchant redistribution');
  if (returnedError) {
    console.error('[MerchantSubstitutions] Could not verify returned stock:', returnedError);
    return NextResponse.json({ error: 'Order allocation could not be verified.' }, { status: 503 });
  }
  const returnedQuantities = new Map<string, number>();
  for (const movement of returnedRows || []) {
    returnedQuantities.set(movement.batch_id, (returnedQuantities.get(movement.batch_id) || 0) + Number(movement.quantity_delta));
  }
  const activeTraceQuantity = (traces || []).reduce(
    (total, trace) => total + Math.max(0, Number(trace.quantity) - (returnedQuantities.get(trace.batch_id) || 0)),
    0
  );
  if ((tracedBatches || []).some(batch => batch.application_id !== application.id)
    || activeTraceQuantity !== Number(item.quantity)) {
    return NextResponse.json({ error: 'Only a fully allocated item from this merchant can be substituted.' }, { status: 409 });
  }

  const offers = asOfferList(application.offered_goods_pricing);
  const offer = offers.find(candidate => Number(candidate.product_id) === replacementProductId);
  const offerPrice = offer ? getOfferPrice(offer, item.size ?? null) : null;
  if (offerPrice === null || Math.abs(offerPrice - Number(item.unit_price)) >= 0.005) {
    return NextResponse.json({ error: 'A replacement must be currently offered at the same item price.' }, { status: 409 });
  }
  const [
    { data: replacement, error: replacementError },
    { data: original, error: originalError },
    { data: stock, error: stockError }
  ] = await Promise.all([
    database.from('products').select('id, name').eq('id', replacementProductId).maybeSingle(),
    database.from('products').select('id, name').eq('id', item.product_id).maybeSingle(),
    database.from('merchant_product_stock_summary')
      .select('available_quantity')
      .eq('application_id', application.id)
      .eq('product_id', replacementProductId)
      .maybeSingle()
  ]);
  if (replacementError || originalError || stockError) {
    console.error('[MerchantSubstitutions] Could not verify replacement stock:', replacementError || originalError || stockError);
    return NextResponse.json({ error: 'Replacement availability could not be verified.' }, { status: 503 });
  }
  if (!replacement || Number(stock?.available_quantity) < Number(item.quantity)) {
    return NextResponse.json({ error: 'The replacement does not have enough available merchant stock.' }, { status: 409 });
  }

  const { data: proposal, error: proposalError } = await database.from('merchant_substitution_proposals')
    .insert({
      application_id: application.id,
      order_id: order.id,
      order_item_id: item.id,
      customer_user_id: order.user_id,
      original_product_id: item.product_id,
      replacement_product_id: replacement.id,
      original_product_name: original?.name || `Product ${item.product_id}`,
      replacement_product_name: replacement.name,
      quantity: item.quantity,
      unit_price: item.unit_price,
      created_by: user.id,
      expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString()
    })
    .select('id, created_at, expires_at')
    .single();
  if (proposalError || !proposal) {
    console.error('[MerchantSubstitutions] Could not create customer proposal:', proposalError);
    if (proposalError?.code === '23505') {
      return NextResponse.json({ error: 'This order item already has a substitution awaiting customer or merchant action.' }, { status: 409 });
    }
    return NextResponse.json({ error: 'The substitution proposal could not be created. Please try again.' }, { status: 503 });
  }

  const { error: notificationError } = await database.from('user_notifications').insert({
    user_id: order.user_id,
    title: 'Choose an order replacement',
    message: `${replacement.name} is offered at the same price for your order. Review and accept or decline within one hour.`,
    icon: 'PackageCheck',
    style: 'primary',
    action_url: `/orders/substitution?proposalId=${proposal.id}`
  });
  if (notificationError) {
    console.error('[MerchantSubstitutions] Could not notify customer about proposal:', notificationError);
    const { error: expireError } = await database.from('merchant_substitution_proposals')
      .update({ status: 'expired' })
      .eq('id', proposal.id)
      .eq('status', 'pending');
    if (expireError) console.error('[MerchantSubstitutions] Could not expire unnotified proposal:', expireError);
    return NextResponse.json({ error: 'The customer could not be notified, so the proposal was not left active.' }, { status: 503 });
  }

  return NextResponse.json({ proposal }, { status: 201 });
}
