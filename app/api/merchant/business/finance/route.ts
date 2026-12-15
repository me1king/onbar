import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { getMerchantPlanAccess } from '@/lib/merchantPlanAccess.server';
import { calculateMerchantOperatingProfit } from '@/lib/merchantProfit.mjs';

export const dynamic = 'force-dynamic';

type QueryError = { message: string; code?: string };
type DeliveredEvent = { application_id: string; order_id: number };
type OrderItem = { id: number; order_id: number; product_id: number | null; quantity: number | null; unit_price: number | null };
type Trace = { order_item_id: number; batch_id: string; quantity: number };
type Batch = { id: string; application_id: string; product_id: number; unit_cost_ksh: number | null };
type Expense = { application_id: string; category: string; amount_ksh: number };

function getConfiguration() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const publicKey = (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)?.trim();
  return url && serviceKey && publicKey ? { url, serviceKey, publicKey } : null;
}

function unavailable(error?: unknown) {
  if (error) console.error('[MerchantBusinessFinance] Finance request failed:', error);
  const message = error && typeof error === 'object' && 'message' in error ? String(error.message) : '';
  return NextResponse.json({
    error: /merchant_businesses|merchant_product_costs|merchant_supplier_invoice|merchant_expense_entries|schema cache|does not exist/i.test(message)
      ? 'Consolidated finance needs the merchant branches, supplier invoice cost, and expense ledger migrations. Apply their documented prerequisites, then refresh.'
      : 'Consolidated branch finance could not be loaded.'
  }, { status: 503, headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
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
    rows.push(...await readPages(from => load(chunk, from, from + 999)));
  }
  return rows;
}

export async function GET(request: Request) {
  const config = getConfiguration();
  if (!config) return NextResponse.json({ error: 'Merchant finance is not configured.' }, { status: 503 });
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return NextResponse.json({ error: 'Sign in to view consolidated business finance.' }, { status: 401 });
  const auth = createClient(config.url, config.publicKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: authData, error: authError } = await auth.auth.getUser(token);
  if (authError || !authData.user?.email || !(authData.user.email_confirmed_at || authData.user.confirmed_at)) {
    return NextResponse.json({ error: 'A verified merchant owner account is required.' }, { status: 401 });
  }
  const database: SupabaseClient = createClient(config.url, config.serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  const { data: business, error: businessError } = await database.from('merchant_businesses')
    .select('id,business_name')
    .eq('owner_user_id', authData.user.id)
    .maybeSingle();
  if (businessError) return unavailable(businessError);
  if (!business) return NextResponse.json({ error: 'Register your approved business location before opening consolidated finance.' }, { status: 403 });

  const { data: locations, error: locationsError } = await database.from('merchant_applications')
    .select('id,business_name,trading_name')
    .eq('business_id', business.id)
    .eq('status', 'approved')
    .order('created_at', { ascending: true })
    .limit(100);
  if (locationsError) return unavailable(locationsError);
  if (!locations?.length) return NextResponse.json({ error: 'This business has no approved locations.' }, { status: 409 });
  try {
    const planAccess = await Promise.all(locations.map(location => getMerchantPlanAccess(database, location.id)));
    if (!planAccess.some(access => access.features.multiLocation)) {
      return NextResponse.json({ error: 'Consolidated branch finance requires an active Multi-location subscription.' }, { status: 403 });
    }
  } catch (error) {
    return unavailable(error);
  }

  const locationIds = locations.map(location => location.id);
  const now = new Date();
  const start = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const startDate = start.toISOString().slice(0, 10);
  const locationNameById = new Map(locations.map(location => [
    location.id,
    location.trading_name || location.business_name
  ]));
  try {
    const [events, batches, costs, expenses] = await Promise.all([
      readPages<DeliveredEvent>(from => database.from('merchant_fulfillment_events')
        .select('application_id,order_id')
        .in('application_id', locationIds)
        .eq('event_type', 'delivered')
        .gte('occurred_at', start.toISOString())
        .range(from, from + 999)),
      readPages<Batch>(from => database.from('merchant_product_batches')
        .select('id,application_id,product_id,unit_cost_ksh')
        .in('application_id', locationIds)
        .range(from, from + 999)),
      readPages<{ application_id: string; product_id: number; unit_cost_ksh: number }>(from => database.from('merchant_product_costs')
        .select('application_id,product_id,unit_cost_ksh')
        .in('application_id', locationIds)
        .range(from, from + 999)),
      readPages<Expense>(from => database.from('merchant_expense_entries')
        .select('application_id,category,amount_ksh')
        .in('application_id', locationIds)
        .gte('incurred_on', startDate)
        .range(from, from + 999))
    ]);
    const orderIds = [...new Set(events.map(event => Number(event.order_id)).filter(Number.isSafeInteger))];
    const items = await readByIds<OrderItem>(orderIds, (chunk, from, to) => database.from('order_items')
      .select('id,order_id,product_id,quantity,unit_price')
      .in('order_id', chunk)
      .range(from, to));
    const traces = await readByIds<Trace>(items.map(item => Number(item.id)), (chunk, from, to) => database.from('merchant_order_item_trace')
      .select('order_item_id,batch_id,quantity')
      .in('order_item_id', chunk)
      .range(from, to));

    const eventKeys = new Set(events.map(event => `${event.application_id}:${Number(event.order_id)}`));
    const batchById = new Map(batches.map(batch => [String(batch.id), batch]));
    const itemById = new Map(items.map(item => [Number(item.id), item]));
    const fallbackCostByKey = new Map(costs.map(cost => [
      `${cost.application_id}:${Number(cost.product_id)}`,
      Number(cost.unit_cost_ksh)
    ]));
    const linesByLocation = new Map<string, Array<{ quantity: number; revenue: number; unitCost: number | null }>>();
    for (const locationId of locationIds) linesByLocation.set(locationId, []);
    for (const trace of traces) {
      const batch = batchById.get(String(trace.batch_id));
      const item = itemById.get(Number(trace.order_item_id));
      if (!batch || !item || !eventKeys.has(`${batch.application_id}:${Number(item.order_id)}`)) continue;
      const quantity = Math.max(0, Number(trace.quantity) || 0);
      if (!quantity) continue;
      const unitCost = Number(batch.unit_cost_ksh) > 0
        ? Number(batch.unit_cost_ksh)
        : fallbackCostByKey.get(`${batch.application_id}:${Number(batch.product_id)}`) ?? null;
      linesByLocation.get(batch.application_id)?.push({
        quantity,
        revenue: quantity * Math.max(0, Number(item.unit_price) || 0),
        unitCost
      });
    }
    const expensesByLocation = new Map<string, { cashFlow: number; operating: number }>();
    for (const locationId of locationIds) expensesByLocation.set(locationId, { cashFlow: 0, operating: 0 });
    for (const expense of expenses) {
      const totals = expensesByLocation.get(expense.application_id);
      if (!totals) continue;
      const amount = Math.max(0, Number(expense.amount_ksh) || 0);
      totals.cashFlow += amount;
      if (expense.category !== 'stock') totals.operating += amount;
    }

    const branchResults = locationIds.map(locationId => {
      const lines = linesByLocation.get(locationId) || [];
      const expenses = expensesByLocation.get(locationId) || { cashFlow: 0, operating: 0 };
      const profit = calculateMerchantOperatingProfit(lines, expenses.operating);
      const deliveredSalesKsh = Math.round(profit.revenueKsh * 100) / 100;
      return {
        applicationId: locationId,
        locationName: locationNameById.get(locationId),
        deliveredSalesKsh,
        deliveredUnits: profit.costedUnits + profit.missingCostUnits,
        costCoveragePercent: profit.costCoveragePercent,
        costOfGoodsKsh: profit.grossProfitKsh === null
          ? null
          : Math.round((profit.revenueKsh - profit.grossProfitKsh) * 100) / 100,
        recordedOperatingExpensesKsh: profit.operatingExpensesKsh,
        recordedOperatingProfitEstimateKsh: profit.operatingProfitEstimateKsh,
        recordedExpensesKsh: Math.round(expenses.cashFlow * 100) / 100,
        cashFlowRunRate30dKsh: Math.round((deliveredSalesKsh - expenses.cashFlow) * 100) / 100,
        missingCostUnits: profit.missingCostUnits
      };
    });
    const combinedLines = [...linesByLocation.values()].flat();
    const combinedCashExpenses = [...expensesByLocation.values()].reduce((sum, item) => sum + item.cashFlow, 0);
    const combinedOperatingExpenses = [...expensesByLocation.values()].reduce((sum, item) => sum + item.operating, 0);
    const combinedProfit = calculateMerchantOperatingProfit(combinedLines, combinedOperatingExpenses);
    const combinedSales = Math.round(combinedProfit.revenueKsh * 100) / 100;
    return NextResponse.json({
      businessName: business.business_name,
      windowDays: 30,
      startDate,
      endDate: now.toISOString().slice(0, 10),
      totals: {
        deliveredSalesKsh: combinedSales,
        costOfGoodsKsh: combinedProfit.grossProfitKsh === null
          ? null
          : Math.round((combinedProfit.revenueKsh - combinedProfit.grossProfitKsh) * 100) / 100,
        costCoveragePercent: combinedProfit.costCoveragePercent,
        recordedOperatingExpensesKsh: combinedProfit.operatingExpensesKsh,
        recordedOperatingProfitEstimateKsh: combinedProfit.operatingProfitEstimateKsh,
        recordedExpensesKsh: Math.round(combinedCashExpenses * 100) / 100,
        cashFlowRunRate30dKsh: Math.round((combinedSales - combinedCashExpenses) * 100) / 100,
        deliveredUnits: combinedProfit.costedUnits + combinedProfit.missingCostUnits,
        missingCostUnits: combinedProfit.missingCostUnits
      },
      locations: branchResults,
      limitations: 'Profit is an estimate from traced delivered sales, recorded supplier unit costs, and entered non-stock expenses. It excludes unrecorded fees, taxes, refunds, and costs. Stock expenses are excluded from operating profit to avoid double-counting supplier costs, but remain in the cash-flow run-rate. Cash-flow run-rate is not a bank balance or forecast.'
    }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
  } catch (error) {
    return unavailable(error);
  }
}
