import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { isSameOriginRequest } from '@/lib/adminAccess.server';
import { getMerchantPlanAccess } from '@/lib/merchantPlanAccess.server';
import { calculateMerchantGrossProfit } from '@/lib/merchantProfit.mjs';
import {
  addKenyaCalendarDays,
  calculateCollectionGap,
  isValidCloseoutAmount,
  kenyaDateFromTimestamp,
  kenyaDayBounds,
  roundCloseoutMoney,
  todayInKenya
} from '@/lib/merchantCloseout';

export const dynamic = 'force-dynamic';

type User = { id: string; email: string };
type Database = SupabaseClient;
type QueryError = { message: string };

type DeliveredEvent = { order_id: number; occurred_at: string };
type OrderRow = { id: number; payment_verified_at: string | null };
type ItemRow = {
  id: number;
  order_id: number;
  product_id: number | null;
  quantity: number | null;
  unit_price: number | null;
  unit_cost?: number | null;
};
type TraceRow = { order_item_id: number; batch_id: string; quantity: number };

const validDate = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};
function getClients() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const publicKey = (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )?.trim();
  if (!url || !serviceKey || !publicKey) return null;
  const options = { auth: { autoRefreshToken: false, persistSession: false } };
  return {
    auth: createClient(url, publicKey, options),
    database: createClient(url, serviceKey, options)
  };
}

async function getAccount(request: Request) {
  const clients = getClients();
  if (!clients) {
    return { response: NextResponse.json({ error: 'Merchant closeout is not configured.' }, { status: 503 }) };
  }
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return { response: NextResponse.json({ error: 'Sign in to access daily closeout.' }, { status: 401 }) };
  const { data, error } = await clients.auth.auth.getUser(token);
  const user = data.user;
  const email = user?.email && (user.email_confirmed_at || user.confirmed_at)
    ? user.email.trim().toLowerCase()
    : '';
  if (error || !user || !email) {
    return { response: NextResponse.json({ error: 'A verified merchant owner account is required.' }, { status: 401 }) };
  }
  return { database: clients.database, user: { id: user.id, email } as User };
}

async function getOwnedLocations(database: Database, user: User) {
  const byUser = await database.from('merchant_applications')
    .select('id,business_name,trading_name')
    .eq('account_user_id', user.id)
    .eq('status', 'approved')
    .order('business_name');
  if (byUser.error) throw byUser.error;

  const byEmail = await database.from('merchant_applications')
    .select('id,business_name,trading_name')
    .eq('email', user.email)
    .eq('status', 'approved')
    .order('business_name');
  if (byEmail.error) throw byEmail.error;

  return [...new Map([...(byUser.data || []), ...(byEmail.data || [])]
    .map(location => [location.id, location])).values()];
}

async function readPages<T>(
  loadPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: QueryError | null }>
) {
  const rows: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await loadPage(from, from + 999);
    if (error) throw error;
    const page = data || [];
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

async function readByIds<T, Id extends number | string>(
  ids: Id[],
  loadPage: (chunk: Id[], from: number, to: number) => PromiseLike<{ data: T[] | null; error: QueryError | null }>
) {
  const rows: T[] = [];
  for (let index = 0; index < ids.length; index += 100) {
    const chunk = ids.slice(index, index + 100);
    rows.push(...await readPages(from => loadPage(chunk, from, from + 999)));
  }
  return rows;
}

async function getSnapshot(database: Database, applicationId: string, date: string, includeProfitAnalytics = false) {
  const weekStart = addKenyaCalendarDays(date, -6);
  const { startAt } = kenyaDayBounds(weekStart);
  const { endAt } = kenyaDayBounds(date);
  const batches = await readPages(from => database.from('merchant_product_batches')
    .select('id,product_id')
    .eq('application_id', applicationId)
    .range(from, from + 999));
  const batchIds = batches.map(batch => batch.id as string);
  const events = await readPages<DeliveredEvent>(from => database.from('merchant_fulfillment_events')
    .select('order_id,occurred_at')
    .eq('application_id', applicationId)
    .eq('event_type', 'delivered')
    .gte('occurred_at', startAt)
    .lt('occurred_at', endAt)
    .order('occurred_at')
    .range(from, from + 999));
  const orderIds = [...new Set(events.map(event => Number(event.order_id)).filter(Number.isSafeInteger))];
  const orders = await readByIds<OrderRow, number>(orderIds, (ids, from, to) => database.from('orders')
    .select('id,payment_verified_at')
    .in('id', ids)
    .range(from, to));
  const items = includeProfitAnalytics
    ? await readByIds<ItemRow, number>(orderIds, (ids, from, to) => database.from('order_items')
      .select('*')
      .in('order_id', ids)
      .range(from, to))
    : await readByIds<ItemRow, number>(orderIds, (ids, from, to) => database.from('order_items')
      .select('id,order_id,product_id,quantity,unit_price')
      .in('order_id', ids)
      .range(from, to));
  const itemIds = new Set(items.map(item => Number(item.id)));
  const traces = itemIds.size
    ? await readByIds<TraceRow, number>([...itemIds], (ids, from, to) => database.from('merchant_order_item_trace')
        .select('order_item_id,batch_id,quantity')
        .in('order_item_id', ids)
        .range(from, to))
    : [];
  const batchProductById = new Map(batches.map(batch => [batch.id as string, Number(batch.product_id)]));
  const ownTraces = traces.filter(trace => batchProductById.has(trace.batch_id));
  const itemById = new Map(items.map(item => [Number(item.id), item]));
  const orderById = new Map(orders.map(order => [Number(order.id), order]));
  const productByItemId = new Map<number, number>();
  for (const trace of ownTraces) {
    const productId = batchProductById.get(trace.batch_id);
    if (productId) {
      productByItemId.set(Number(trace.order_item_id), productId);
    }
  }

  const productIds = [...new Set(productByItemId.values())];
  const products = productIds.length
    ? await readByIds<{ id: number; name: string }, number>(productIds, (ids, from, to) => database.from('products')
      .select('id,name')
      .in('id', ids)
      .range(from, to))
    : [];
  const productNames = new Map(products.map(product => [Number(product.id), product.name]));
  const daily = new Map<string, {
    deliveredItemValueKsh: number;
    verifiedOnlineItemValueKsh: number;
    unverifiedCollectionItemValueKsh: number;
    deliveredOrderIds: Set<number>;
    verifiedOrderIds: Set<number>;
    unverifiedCollectionOrderIds: Set<number>;
    profitLines: Array<{ quantity: number; revenue: number; unitCost: number | null }>;
  }>();
  const popular = new Map<number, { name: string; value: number; quantity: number; profitLines: Array<{ quantity: number; revenue: number; unitCost: number | null }> }>();
  const eventByOrderId = new Map<number, DeliveredEvent>();
  for (const event of events) {
    eventByOrderId.set(Number(event.order_id), event);
    const day = kenyaDateFromTimestamp(event.occurred_at);
    if (!daily.has(day)) daily.set(day, {
      deliveredItemValueKsh: 0,
      verifiedOnlineItemValueKsh: 0,
      unverifiedCollectionItemValueKsh: 0,
      deliveredOrderIds: new Set(),
      verifiedOrderIds: new Set(),
      unverifiedCollectionOrderIds: new Set(),
      profitLines: []
    });
    daily.get(day)!.deliveredOrderIds.add(Number(event.order_id));
  }
  for (const trace of ownTraces) {
    const item = itemById.get(Number(trace.order_item_id));
    if (!item) continue;
    const orderId = Number(item.order_id);
    const order = orderById.get(orderId);
    const event = eventByOrderId.get(orderId);
    if (!order || !event) continue;
    const day = kenyaDateFromTimestamp(event.occurred_at);
    const stats = daily.get(day);
    if (!stats) continue;
    const quantity = Math.max(0, Number(trace.quantity) || 0);
    const value = roundCloseoutMoney(quantity * (Number(item.unit_price) || 0));
    stats.deliveredItemValueKsh += value;
    if (includeProfitAnalytics) {
      stats.profitLines.push({
        quantity,
        revenue: value,
        unitCost: item.unit_cost == null ? null : Number(item.unit_cost)
      });
    }
    const verifiedOnline = Boolean(order.payment_verified_at);
    if (verifiedOnline) {
      stats.verifiedOnlineItemValueKsh += value;
      stats.verifiedOrderIds.add(orderId);
    } else {
      stats.unverifiedCollectionItemValueKsh += value;
      stats.unverifiedCollectionOrderIds.add(orderId);
    }
    const productId = productByItemId.get(Number(item.id)) || Number(item.product_id);
    if (productId) {
      const product = popular.get(productId) || {
        name: productNames.get(productId) || `Product #${productId}`,
        value: 0,
        quantity: 0,
        profitLines: []
      };
      product.value += value;
      product.quantity += quantity;
      if (includeProfitAnalytics) {
        product.profitLines.push({
          quantity,
          revenue: value,
          unitCost: item.unit_cost == null ? null : Number(item.unit_cost)
        });
      }
      popular.set(productId, product);
    }
  }
  const salesByDay = Array.from({ length: 7 }, (_, index) => {
    const day = addKenyaCalendarDays(weekStart, index);
    const stats = daily.get(day);
    const daySnapshot = {
      date: day,
      deliveredItemValueKsh: roundCloseoutMoney(stats?.deliveredItemValueKsh || 0),
      verifiedOnlineItemValueKsh: roundCloseoutMoney(stats?.verifiedOnlineItemValueKsh || 0),
      unverifiedCollectionItemValueKsh: roundCloseoutMoney(stats?.unverifiedCollectionItemValueKsh || 0),
      deliveredOrders: stats?.deliveredOrderIds.size || 0,
      verifiedOnlineOrders: stats?.verifiedOrderIds.size || 0,
      unverifiedCollectionOrders: stats?.unverifiedCollectionOrderIds.size || 0
    };
    return includeProfitAnalytics
      ? { ...daySnapshot, grossProfit: calculateMerchantGrossProfit(stats?.profitLines || []) }
      : daySnapshot;
  });
  const selectedDay = salesByDay.find(day => day.date === date)!;

  const [stockEvents, adjustments, openIssues] = await Promise.all([
    readPages(from => database.from('merchant_application_events')
      .select('created_at,details')
      .eq('application_id', applicationId)
      .eq('event_type', 'stock_confirmed')
      .gte('created_at', startAt)
      .lt('created_at', endAt)
      .order('created_at', { ascending: false })
      .range(from, from + 999)),
    batchIds.length
      ? readByIds<{ quantity_delta: number }, string>(batchIds, (ids, from, to) => database.from('merchant_inventory_movements')
        .select('quantity_delta')
        .in('batch_id', ids)
        .eq('movement_type', 'adjusted')
        .gte('created_at', startAt)
        .lt('created_at', endAt)
        .range(from, to))
      : Promise.resolve([]),
    readPages(from => database.from('merchant_incidents')
      .select('id')
      .eq('application_id', applicationId)
      .in('status', ['reported', 'triaged', 'investigating', 'action_required'])
      .range(from, from + 999))
  ]);
  const adjustmentUnits = adjustments.reduce((total, row) => total + Math.abs(Number(row.quantity_delta) || 0), 0);
  const stockConfirmationDates = stockEvents.map(event => event.created_at);

  const productTotals = [...popular.entries()]
    .map(([productId, totals]) => ({
      productId,
      name: totals.name,
      deliveredItemValueKsh: roundCloseoutMoney(totals.value),
      quantity: totals.quantity,
      ...(includeProfitAnalytics
        ? { grossProfit: calculateMerchantGrossProfit(totals.profitLines) }
        : {})
    }))
    .sort((left, right) => right.deliveredItemValueKsh - left.deliveredItemValueKsh)
    .slice(0, 5);

  return {
    date,
    profitAnalytics: includeProfitAnalytics,
    selectedDay,
    salesByDay,
    popularProducts: productTotals,
    stockCheckCount: stockEvents.length,
    lastStockCheckAt: stockConfirmationDates[0] || null,
    stockAdjustmentCount: adjustments.length,
    stockAdjustmentUnits: adjustmentUnits,
    unresolvedIssueCount: openIssues.length
  };
}

function unavailable(error: unknown) {
  const message = error instanceof Error
    ? error.message
    : typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string'
      ? error.message
      : 'Unknown closeout error';
  console.error('[MerchantCloseout] Closeout request failed:', error);
  return NextResponse.json({
    error: /merchant_daily_closeout|merchant_daily_closeout_events|schema cache|does not exist/i.test(message)
      ? 'Daily closeout is not installed yet. Apply supabase/MERCHANT_DAILY_CLOSEOUT_MIGRATION.sql.'
      : 'Merchant closeout data could not be loaded.'
  }, { status: 503 });
}

export async function GET(request: Request) {
  const account = await getAccount(request);
  if ('response' in account) return account.response;
  try {
    const url = new URL(request.url);
    const date = url.searchParams.get('date') || todayInKenya();
    const applicationId = url.searchParams.get('applicationId') || '';
    if (!validDate(date) || date > todayInKenya()) {
      return NextResponse.json({ error: 'Choose a valid closeout date that is not in the future.' }, { status: 400 });
    }
    const locations = await getOwnedLocations(account.database, account.user);
    if (!locations.length) {
      return NextResponse.json({ locations: [], error: 'No approved business location is linked to this owner account.' }, { status: 200 });
    }
    const location = locations.find(item => item.id === applicationId) || locations[0];
    if (applicationId && location.id !== applicationId) {
      return NextResponse.json({ error: 'That approved business location is not linked to your owner account.' }, { status: 403 });
    }
    const planAccess = await getMerchantPlanAccess(account.database, location.id);
    const [snapshot, closeouts] = await Promise.all([
      getSnapshot(account.database, location.id, date, planAccess.features.profitAnalytics),
      account.database.from('merchant_daily_closeouts')
        .select('id,application_id,closeout_date,delivered_item_value_ksh,cash_collected_ksh,mpesa_collected_ksh,refunds_ksh,fees_ksh,collection_gap_ksh,notes,submitted_at,updated_at')
        .eq('application_id', location.id)
        .gte('closeout_date', addKenyaCalendarDays(date, -6))
        .lte('closeout_date', date)
        .order('closeout_date', { ascending: false })
    ]);
    if (closeouts.error) throw closeouts.error;
    const savedCloseout = (closeouts.data || []).find(row => row.closeout_date === date) || null;
    return NextResponse.json({
      locations,
      selectedLocation: location,
      planAccess: {
        planName: planAccess.planName,
        accessActive: planAccess.accessActive,
        profitAnalytics: planAccess.features.profitAnalytics
      },
      snapshot,
      closeout: savedCloseout,
      recentCloseouts: closeouts.data || []
    }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
  } catch (error) {
    return unavailable(error);
  }
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  }
  const account = await getAccount(request);
  if ('response' in account) return account.response;
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Send a valid daily closeout.' }, { status: 400 });
  }

  const applicationId = typeof body.applicationId === 'string' ? body.applicationId : '';
  const date = typeof body.date === 'string' ? body.date : '';
  const cash = Number(body.cashCollectedKsh);
  const mpesa = Number(body.mpesaCollectedKsh);
  const refunds = Number(body.refundsKsh);
  const fees = Number(body.feesKsh);
  const notes = typeof body.notes === 'string' ? body.notes.trim() : '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(applicationId)
    || !validDate(date) || date > todayInKenya()
    || [cash, mpesa, refunds, fees].some(value => !isValidCloseoutAmount(value))
    || notes.length > 500) {
    return NextResponse.json({ error: 'Check the business, date, collection amounts, refunds, fees, and 500-character note limit.' }, { status: 400 });
  }

  try {
    const locations = await getOwnedLocations(account.database, account.user);
    if (!locations.some(location => location.id === applicationId)) {
      return NextResponse.json({ error: 'That approved business location is not linked to your owner account.' }, { status: 403 });
    }
    const snapshot = await getSnapshot(account.database, applicationId, date);
    const itemSales = snapshot.selectedDay.deliveredItemValueKsh;
    const collectionGap = calculateCollectionGap(itemSales, refunds, cash, mpesa);
    const now = new Date().toISOString();
    const existing = await account.database.from('merchant_daily_closeouts')
      .select('id,submitted_at')
      .eq('application_id', applicationId)
      .eq('closeout_date', date)
      .maybeSingle();
    if (existing.error) throw existing.error;
    const { data, error } = await account.database.from('merchant_daily_closeouts')
      .upsert({
        application_id: applicationId,
        closeout_date: date,
        delivered_item_value_ksh: itemSales,
        cash_collected_ksh: roundCloseoutMoney(cash),
        mpesa_collected_ksh: roundCloseoutMoney(mpesa),
        refunds_ksh: roundCloseoutMoney(refunds),
        fees_ksh: roundCloseoutMoney(fees),
        collection_gap_ksh: collectionGap,
        notes: notes || null,
        submitted_by: account.user.id,
        submitted_at: existing.data?.submitted_at || now,
        updated_at: now
      }, { onConflict: 'application_id,closeout_date' })
      .select('id,application_id,closeout_date,delivered_item_value_ksh,cash_collected_ksh,mpesa_collected_ksh,refunds_ksh,fees_ksh,collection_gap_ksh,notes,submitted_at,updated_at')
      .single();
    if (error) throw error;
    return NextResponse.json({ closeout: data }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return unavailable(error);
  }
}
