import { createHash, randomBytes } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { isSameOriginRequest } from '@/lib/adminAccess.server';
import { getMerchantPlanAccess } from '@/lib/merchantPlanAccess.server';
import { calculateRestockRecommendations } from '@/lib/merchantRestock.mjs';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type RequestedItem = { name: string; quantity: number; unit: string };
type SupplierInvite = { name: string; email: string };

function getConfiguration() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const publicKey = (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )?.trim();
  return url && serviceKey && publicKey ? { url, serviceKey, publicKey } : null;
}

async function getAccount(request: Request) {
  const configuration = getConfiguration();
  if (!configuration) return { response: NextResponse.json({ error: 'Merchant procurement is not configured.' }, { status: 503 }) };
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return { response: NextResponse.json({ error: 'Sign in to manage supplier orders.' }, { status: 401 }) };
  const auth = createClient(configuration.url, configuration.publicKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  const { data, error } = await auth.auth.getUser(token);
  if (error || !data.user?.email || !(data.user.email_confirmed_at || data.user.confirmed_at)) {
    return { response: NextResponse.json({ error: 'A verified merchant account is required.' }, { status: 401 }) };
  }
  return {
    database: createClient(configuration.url, configuration.serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false }
    }),
    user: data.user,
    email: data.user.email.trim().toLowerCase()
  };
}

function missingMigration(error: { message?: string }) {
  return /merchant_procurement_requests|merchant_supplier_quotes|award_merchant_supplier_quote|schema cache|does not exist/i
    .test(error.message || '');
}

function unavailable(error: { code?: string; message?: string }) {
  console.error('[MerchantProcurement] Procurement request failed:', error);
  return NextResponse.json({
    error: missingMigration(error)
      ? 'Supplier procurement is not installed. Apply supabase/MERCHANT_SUPPLIER_PROCUREMENT_MIGRATION.sql.'
      : 'Supplier procurement could not be completed.'
  }, { status: 503 });
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

async function readPages<T>(
  load: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>
) {
  const rows: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await load(from, from + 999);
    if (error) throw error;
    const page = data || [];
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

async function readInChunks<T, Id extends number | string>(
  ids: Id[],
  load: (chunk: Id[], from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>
) {
  const rows: T[] = [];
  for (let index = 0; index < ids.length; index += 100) {
    const chunk = ids.slice(index, index + 100);
    rows.push(...await readPages(from => load(chunk, from, from + 999)));
  }
  return rows;
}

async function getRestockRecommendations(database: SupabaseClient, applicationId: string) {
  try {
    const [stocks, thresholds, batches, deliveredEvents] = await Promise.all([
      readPages(from => database.from('merchant_product_stock_summary')
        .select('product_id, available_quantity')
        .eq('application_id', applicationId)
        .range(from, from + 999)),
      readPages(from => database.from('merchant_stock_alert_settings')
        .select('product_id, threshold')
        .eq('application_id', applicationId)
        .range(from, from + 999)),
      readPages(from => database.from('merchant_product_batches')
        .select('id, product_id')
        .eq('application_id', applicationId)
        .range(from, from + 999)),
      readPages(from => database.from('merchant_fulfillment_events')
        .select('order_id')
        .eq('application_id', applicationId)
        .eq('event_type', 'delivered')
        .gte('occurred_at', new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString())
        .range(from, from + 999))
    ]);

    const orderIds = [...new Set(deliveredEvents.map(event => Number(event.order_id)).filter(Number.isSafeInteger))];
    const items = await readInChunks<{ id: number; order_id: number; product_id: number | null } , number>(
      orderIds,
      (chunk, from, to) => database.from('order_items')
        .select('id, order_id, product_id')
        .in('order_id', chunk)
        .range(from, to)
    );
    const itemIds = items.map(item => item.id);
    const traces = await readInChunks<{ order_item_id: number; batch_id: string; quantity: number }, number>(
      itemIds,
      (chunk, from, to) => database.from('merchant_order_item_trace')
        .select('order_item_id, batch_id, quantity')
        .in('order_item_id', chunk)
        .range(from, to)
    );
    const productIdByBatch = new Map(batches.map(batch => [String(batch.id), Number(batch.product_id)]));
    const salesByProduct = new Map<number, number>();
    for (const trace of traces) {
      const productId = productIdByBatch.get(String(trace.batch_id));
      const quantity = Math.max(0, Number(trace.quantity) || 0);
      if (productId && quantity) salesByProduct.set(productId, (salesByProduct.get(productId) || 0) + quantity);
    }

    const productIds = [...new Set([
      ...stocks.map(row => Number(row.product_id)),
      ...thresholds.map(row => Number(row.product_id))
    ].filter(Number.isSafeInteger))];
    const products = productIds.length
      ? await readInChunks<{ id: number; name: string }, number>(productIds, (chunk, from, to) =>
        database.from('products').select('id, name').in('id', chunk).range(from, to))
      : [];
    return {
      suggestions: calculateRestockRecommendations({
        products,
        stock: stocks.map(row => ({ productId: row.product_id, available: row.available_quantity })),
        thresholds: thresholds.map(row => ({ productId: row.product_id, threshold: row.threshold })),
        sales: [...salesByProduct].map(([productId, quantity]) => ({ productId, quantity }))
      }),
      error: null
    };
  } catch (error) {
    console.error('[MerchantProcurement] Could not calculate restock estimates:', error);
    return {
      suggestions: [],
      error: error instanceof Error && /merchant_stock_alert_settings|merchant_product_stock_summary|schema cache|does not exist/i.test(error.message)
        ? 'Restock estimates need the merchant stock-count and smart stock-alert migrations.'
        : 'Restock estimates are temporarily unavailable; supplier requests are still available.'
    };
  }
}

function readItems(value: unknown): RequestedItem[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100) return null;
  const items: RequestedItem[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const record = item as Record<string, unknown>;
    const name = typeof record.name === 'string' ? record.name.trim() : '';
    const unit = typeof record.unit === 'string' ? record.unit.trim() : '';
    const quantity = Number(record.quantity);
    if (!name || name.length > 120 || !unit || unit.length > 30
      || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100000) return null;
    items.push({ name, unit, quantity });
  }
  return items;
}

function readSuppliers(value: unknown): SupplierInvite[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 10) return null;
  const suppliers: SupplierInvite[] = [];
  const emails = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const record = item as Record<string, unknown>;
    const name = typeof record.name === 'string' ? record.name.trim() : '';
    const email = typeof record.email === 'string' ? record.email.trim().toLowerCase() : '';
    if (name.length < 2 || name.length > 160 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
      || email.length > 254 || emails.has(email)) return null;
    emails.add(email);
    suppliers.push({ name, email });
  }
  return suppliers;
}

async function verifyMerchantLocation(
  database: SupabaseClient,
  applicationId: string,
  email: string
) {
  return database.from('merchant_applications')
    .select('id')
    .eq('id', applicationId)
    .eq('email', email)
    .eq('status', 'approved')
    .maybeSingle();
}

export async function GET(request: Request) {
  const account = await getAccount(request);
  if ('response' in account) return account.response;
  const applicationId = new URL(request.url).searchParams.get('applicationId') || '';
  if (!isUuid(applicationId)) return NextResponse.json({ error: 'Choose a valid business location.' }, { status: 400 });
  const { data: location, error: locationError } = await verifyMerchantLocation(account.database, applicationId, account.email);
  if (locationError) return unavailable(locationError);
  if (!location) return NextResponse.json({ error: 'That approved business location is not linked to your account.' }, { status: 403 });
  let planAccess;
  try {
    planAccess = await getMerchantPlanAccess(account.database, applicationId);
  } catch (error) {
    return unavailable(error instanceof Error ? { message: error.message } : { message: 'Plan access could not be verified.' });
  }
  if (!planAccess.features.supplierProcurement) {
    return NextResponse.json({ error: 'Supplier procurement requires an active Growth or Multi-location subscription. Review plans at /merchant/billing.' }, { status: 403 });
  }

  const { data: requests, error } = await account.database.from('merchant_procurement_requests')
    .select('id,application_id,title,requested_items,status,awarded_quote_id,created_at,updated_at')
    .eq('application_id', applicationId)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) return unavailable(error);
  const requestIds = (requests || []).map(row => row.id);
  const { data: quotes, error: quotesError } = requestIds.length
    ? await account.database.from('merchant_supplier_quotes')
      .select('id,request_id,supplier_name,supplier_email,status,quote_items,quoted_total_ksh,expected_delivery_on,supplier_note,invoice_reference,invoice_total_ksh,created_at,updated_at')
      .in('request_id', requestIds)
      .order('quoted_total_ksh', { ascending: true })
    : { data: [], error: null };
  if (quotesError) return unavailable(quotesError);
  const restock = await getRestockRecommendations(account.database, applicationId);
  return NextResponse.json({
    requests: requests || [],
    quotes: quotes || [],
    restockSuggestions: restock.suggestions,
    restockSuggestionsError: restock.error
  }, {
    headers: { 'Cache-Control': 'private, no-store, max-age=0' }
  });
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  const account = await getAccount(request);
  if ('response' in account) return account.response;

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Send a valid supplier procurement action.' }, { status: 400 });
  }

  const applicationId = body.applicationId;
  if (!isUuid(applicationId)) return NextResponse.json({ error: 'Choose a valid business location.' }, { status: 400 });
  const { data: location, error: locationError } = await verifyMerchantLocation(account.database, applicationId, account.email);
  if (locationError) return unavailable(locationError);
  if (!location) return NextResponse.json({ error: 'That approved business location is not linked to your account.' }, { status: 403 });
  let planAccess;
  try {
    planAccess = await getMerchantPlanAccess(account.database, applicationId);
  } catch (error) {
    return unavailable(error instanceof Error ? { message: error.message } : { message: 'Plan access could not be verified.' });
  }
  if (!planAccess.features.supplierProcurement) {
    return NextResponse.json({ error: 'Supplier procurement requires an active Growth or Multi-location subscription. Review plans at /merchant/billing.' }, { status: 403 });
  }

  if (body.action === 'create-request') {
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const items = readItems(body.items);
    const suppliers = readSuppliers(body.suppliers);
    if (title.length < 3 || title.length > 160 || !items || !suppliers) {
      return NextResponse.json({
        error: 'Add a request title, 1–100 products with quantities and units, and 1–10 suppliers with valid names and emails.'
      }, { status: 400 });
    }

    const { data: procurement, error: procurementError } = await account.database
      .from('merchant_procurement_requests')
      .insert({
        application_id: applicationId,
        title,
        requested_items: items,
        created_by: account.user.id
      })
      .select('id')
      .single();
    if (procurementError || !procurement) return unavailable(procurementError || { message: 'Request record was not returned.' });

    const tokenByEmail = new Map<string, string>();
    const quoteRows = suppliers.map(supplier => {
      const accessToken = randomBytes(32).toString('hex');
      tokenByEmail.set(supplier.email, accessToken);
      return {
        request_id: procurement.id,
        supplier_name: supplier.name,
        supplier_email: supplier.email,
        access_token_hash: createHash('sha256').update(accessToken).digest('hex'),
        access_expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
      };
    });
    const { data: quotes, error: quotesError } = await account.database
      .from('merchant_supplier_quotes')
      .insert(quoteRows)
      .select('id,request_id,supplier_name,supplier_email,status,created_at');
    if (quotesError || !quotes) {
      const { error: cleanupError } = await account.database
        .from('merchant_procurement_requests')
        .delete()
        .eq('id', procurement.id);
      if (cleanupError) console.error('[MerchantProcurement] Failed to roll back an incomplete request:', cleanupError);
      return unavailable(quotesError || { message: 'Supplier quote invitations were not saved.' });
    }
    const baseUrl = new URL(request.url).origin;
    return NextResponse.json({
      requestId: procurement.id,
      invites: quotes.map(quote => ({
        quoteId: quote.id,
        supplierName: quote.supplier_name,
        supplierEmail: quote.supplier_email,
        url: `${baseUrl}/supplier/quote/${tokenByEmail.get(quote.supplier_email)}`
      }))
    }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  }

  if (body.action === 'award-quote' && isUuid(body.requestId) && isUuid(body.quoteId)) {
    const { error } = await account.database.rpc('award_merchant_supplier_quote', {
      p_application_id: applicationId,
      p_request_id: body.requestId,
      p_quote_id: body.quoteId
    });
    if (error) {
      if (/not open|quote that has been submitted/i.test(error.message)) {
        return NextResponse.json({ error: error.message }, { status: 409 });
      }
      return unavailable(error);
    }
    return NextResponse.json({ awarded: true }, { headers: { 'Cache-Control': 'no-store' } });
  }

  if (body.action === 'confirm-received' && isUuid(body.quoteId)) {
    const { data: quote, error: quoteError } = await account.database
      .from('merchant_supplier_quotes')
      .select('id,request_id,status,merchant_procurement_requests!inner(application_id)')
      .eq('id', body.quoteId)
      .eq('merchant_procurement_requests.application_id', applicationId)
      .maybeSingle();
    if (quoteError) return unavailable(quoteError);
    if (!quote || quote.status !== 'in_transit') {
      return NextResponse.json({ error: 'Only an in-transit supplier order can be marked received.' }, { status: 409 });
    }
    const { data: updated, error } = await account.database.from('merchant_supplier_quotes')
      .update({ status: 'received', updated_at: new Date().toISOString() })
      .eq('id', quote.id)
      .eq('status', 'in_transit')
      .select('id')
      .maybeSingle();
    if (error) return unavailable(error);
    if (!updated) return NextResponse.json({ error: 'The supplier order changed before receipt was recorded. Refresh and try again.' }, { status: 409 });
    return NextResponse.json({ received: true }, { headers: { 'Cache-Control': 'no-store' } });
  }

  return NextResponse.json({ error: 'Choose a supported supplier procurement action.' }, { status: 400 });
}
