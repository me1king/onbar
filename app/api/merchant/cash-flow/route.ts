import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { addKenyaCalendarDays, kenyaDateFromTimestamp, todayInKenya } from '@/lib/merchantCloseout';
import { getMerchantPlanAccess } from '@/lib/merchantPlanAccess.server';
import { calculateMerchantCashflowProjection } from '@/lib/merchantCashflow.mjs';
import { calculateMerchantOperatingProfit } from '@/lib/merchantProfit.mjs';

export const dynamic = 'force-dynamic';

type QueryError = { message: string; code?: string };
type DeliveredEvent = { order_id: number; occurred_at: string };
type OrderItem = { id: number; order_id: number; product_id: number | null; quantity: number | null; unit_price: number | null };
type ItemTrace = { order_item_id: number; batch_id: string; quantity: number };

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

async function readPages<T>(
  load: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: QueryError | null }>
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

async function readByIds<T>(
  ids: number[],
  load: (chunk: number[], from: number, to: number) => PromiseLike<{ data: T[] | null; error: QueryError | null }>
) {
  const rows: T[] = [];
  for (let index = 0; index < ids.length; index += 100) {
    const chunk = ids.slice(index, index + 100);
    rows.push(...await readPages((from, to) => load(chunk, from, to)));
  }
  return rows;
}

function unavailable(error: QueryError) {
  console.error('[MerchantCashFlow] Forecast data could not be loaded:', error);
  const migrationMissing = /merchant_product_batches|merchant_product_costs|merchant_fulfillment_events|merchant_order_item_trace|merchant_expense_entries|schema cache|does not exist/i
    .test(error.message || '');
  return NextResponse.json({
    error: migrationMissing
      ? 'Cash-flow forecasting needs merchant operations, traceability, and expense-ledger migrations to be installed.'
      : 'Cash-flow forecast data could not be loaded.'
  }, { status: 503 });
}

export async function GET(request: Request) {
  const clients = getClients();
  if (!clients) return NextResponse.json({ error: 'Merchant cash-flow forecasting is not configured.' }, { status: 503 });
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return NextResponse.json({ error: 'Sign in to view your cash-flow forecast.' }, { status: 401 });

  const { data: authData, error: authError } = await clients.auth.auth.getUser(token);
  const user = authData.user;
  const email = user?.email && (user.email_confirmed_at || user.confirmed_at)
    ? user.email.trim().toLowerCase()
    : '';
  if (authError || !user || !email) {
    return NextResponse.json({ error: 'A verified merchant owner account is required.' }, { status: 401 });
  }

  const [byUser, byEmail] = await Promise.all([
    clients.database.from('merchant_applications')
      .select('id,business_name,trading_name')
      .eq('account_user_id', user.id)
      .eq('status', 'approved'),
    clients.database.from('merchant_applications')
      .select('id,business_name,trading_name')
      .eq('email', email)
      .eq('status', 'approved')
  ]);
  if (byUser.error || byEmail.error) return unavailable(byUser.error || byEmail.error!);
  const locations = [...new Map([...(byUser.data || []), ...(byEmail.data || [])]
    .map(location => [location.id, location])).values()];
  const requestedId = new URL(request.url).searchParams.get('applicationId');
  if (requestedId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestedId)) {
    return NextResponse.json({ error: 'Choose a valid business location.' }, { status: 400 });
  }
  const location = requestedId
    ? locations.find(candidate => candidate.id === requestedId)
    : locations[0];
  if (!location) {
    if (requestedId) return NextResponse.json({ error: 'That approved business location is not linked to your account.' }, { status: 403 });
    return NextResponse.json({ locations: [], selectedLocation: null, forecast: null });
  }

  let planAccess;
  try {
    planAccess = await getMerchantPlanAccess(clients.database, location.id);
  } catch (error) {
    return unavailable({ message: error instanceof Error ? error.message : 'Plan access could not be verified.' });
  }
  if (!planAccess.features.cashFlowForecast) {
    return NextResponse.json({
      error: 'Cash-flow forecasts require an active Growth or Multi-location subscription. Review plans at /merchant/billing.',
      planAccess
    }, { status: 403 });
  }

  const today = todayInKenya();
  const startDate = addKenyaCalendarDays(today, -29);
  const endDate = addKenyaCalendarDays(today, 1);
  const startAt = `${startDate}T00:00:00+03:00`;
  const endAt = `${endDate}T00:00:00+03:00`;

  try {
    const [batches, events, expenseRows, productCosts] = await Promise.all([
      readPages<{ id: string; product_id: number; unit_cost_ksh: number | null }>(from => clients.database.from('merchant_product_batches')
        .select('id,product_id,unit_cost_ksh')
        .eq('application_id', location.id)
        .range(from, from + 999)),
      readPages<DeliveredEvent>(from => clients.database.from('merchant_fulfillment_events')
        .select('order_id,occurred_at')
        .eq('application_id', location.id)
        .eq('event_type', 'delivered')
        .gte('occurred_at', startAt)
        .lt('occurred_at', endAt)
        .order('occurred_at', { ascending: true })
        .range(from, from + 999)),
      readPages<{ incurred_on: string; amount_ksh: number; category: string }>(from => clients.database.from('merchant_expense_entries')
        .select('incurred_on,amount_ksh,category')
        .eq('application_id', location.id)
        .gte('incurred_on', startDate)
        .lte('incurred_on', today)
        .range(from, from + 999)),
      readPages<{ product_id: number; unit_cost_ksh: number }>(from => clients.database.from('merchant_product_costs')
        .select('product_id,unit_cost_ksh')
        .eq('application_id', location.id)
        .range(from, from + 999))
    ]);

    const orderIds = [...new Set(events.map(event => Number(event.order_id)).filter(Number.isSafeInteger))];
    const items = orderIds.length
      ? await readByIds<OrderItem>(orderIds, (ids, from, to) => clients.database.from('order_items')
        .select('id,order_id,product_id,quantity,unit_price')
        .in('order_id', ids)
        .range(from, to))
      : [];
    const itemIds = items.map(item => Number(item.id)).filter(Number.isSafeInteger);
    const traces = itemIds.length
      ? await readByIds<ItemTrace>(itemIds, (ids, from, to) => clients.database.from('merchant_order_item_trace')
        .select('order_item_id,batch_id,quantity')
        .in('order_item_id', ids)
        .range(from, to))
      : [];

    const batchById = new Map(batches.map(batch => [String(batch.id), batch]));
    const itemById = new Map(items.map(item => [Number(item.id), item]));
    const eventByOrderId = new Map(events.map(event => [Number(event.order_id), event]));
    const salesByDate = new Map<string, number>();
    const profitLines: Array<{ quantity: number; revenue: number; unitCost: number | null }> = [];
    for (const trace of traces) {
      const batch = batchById.get(String(trace.batch_id));
      const item = itemById.get(Number(trace.order_item_id));
      const event = item ? eventByOrderId.get(Number(item.order_id)) : undefined;
      if (!batch || !item || !event) continue;
      const date = kenyaDateFromTimestamp(event.occurred_at);
      const quantity = Math.max(0, Number(trace.quantity) || 0);
      const unitPrice = Math.max(0, Number(item.unit_price) || 0);
      const revenue = quantity * unitPrice;
      salesByDate.set(date, (salesByDate.get(date) || 0) + revenue);
      const merchantProductCost = productCosts.find(cost => Number(cost.product_id) === Number(batch.product_id));
      const unitCost = Number(batch.unit_cost_ksh) > 0
        ? Number(batch.unit_cost_ksh)
        : merchantProductCost && Number(merchantProductCost.unit_cost_ksh) > 0
          ? Number(merchantProductCost.unit_cost_ksh)
          : null;
      profitLines.push({ quantity, revenue, unitCost });
    }

    const operatingExpensesKsh = expenseRows
      .filter(row => row.category !== 'stock')
      .reduce((total, row) => total + Math.max(0, Number(row.amount_ksh) || 0), 0);
    const operatingProfit = calculateMerchantOperatingProfit(profitLines, operatingExpensesKsh);
    const forecast = calculateMerchantCashflowProjection({
      today,
      windowDays: 30,
      sales: [...salesByDate].map(([date, deliveredSalesKsh]) => ({ date, deliveredSalesKsh })),
      expenses: (expenseRows || []).map(row => ({
        date: row.incurred_on,
        recordedExpensesKsh: Number(row.amount_ksh)
      }))
    });
    return NextResponse.json({
      locations,
      selectedLocation: location,
      forecast,
      operatingProfit,
      planAccess,
      note: 'This is a simple 30-day run-rate estimate from recorded, traced delivered sales and entered expenses. It is not a cash balance or guaranteed forecast; unrecorded costs, refunds, fees, tax, and future changes are excluded.',
      profitNote: 'Recorded operating profit estimate uses traced delivered sales, invoice-synced or manually recorded product costs, and entered non-stock expenses. It is withheld when any sold units lack cost. It excludes unrecorded fees, taxes, refunds, and costs; stock expenses are excluded to avoid counting the same supplier costs twice.'
    }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
  } catch (error) {
    return unavailable(error && typeof error === 'object' && 'message' in error
      ? { message: String(error.message), ...('code' in error ? { code: String(error.code) } : {}) }
      : { message: 'Cash-flow records could not be loaded.' });
  }
}
