import { revalidatePath } from 'next/cache';
import { NextResponse } from 'next/server';
import { getAdminSession, hasAdminPermission, isSameOriginRequest } from '@/lib/adminAccess.server';
import { createServerSupabaseClient } from '@/lib/serverSupabase';

export const dynamic = 'force-dynamic';

const MAX_PRODUCT_COST = 100_000_000;

function migrationHint(error: { code?: string; message: string } | null, migration: string) {
  if (!error) return null;
  const missing = error.code === '42P01' || error.code === 'PGRST205' || error.code === '42703' || error.code === 'PGRST204';
  return missing ? `Required finance schema is missing; apply ${migration}.` : error.message;
}

async function getFinanceAccess() {
  const session = await getAdminSession();
  if (!session) return { response: NextResponse.json({ error: 'Admin access required.' }, { status: 401 }) };
  if (!hasAdminPermission(session, 'can_view_revenue') && !hasAdminPermission(session, 'can_execute_payouts')) {
    return { response: NextResponse.json({ error: 'Financial data access is required.' }, { status: 403 }) };
  }
  const database = createServerSupabaseClient();
  if (!database) {
    return { response: NextResponse.json({ error: 'Server-side financial database access is not configured.' }, { status: 503 }) };
  }
  return { session, database };
}

export async function GET() {
  const access = await getFinanceAccess();
  if ('response' in access) return access.response;

  const now = new Date();
  const forecastTo = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const forecastFrom = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 6, 1));
  const [
    ledger,
    journal,
    products,
    taxEntries,
    reconciliation,
    expenses,
    refunds,
    reconciliationImports
  ] = await Promise.all([
    access.database.from('financial_ledger')
      .select('id, order_id, entry_type, amount, description, is_reconciled, created_at')
      .order('created_at', { ascending: false })
      .limit(1000),
    access.database.from('finance_journal_lines')
      .select('id, transaction_id, account_code, debit, credit, transaction:finance_journal_transactions!inner(reference_type,reference_id,description,created_by,created_at,metadata)')
      .gte('created_at', new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString())
      .order('created_at', { ascending: false })
      .limit(5000),
    access.database.from('products')
      .select('id,name,stock,cost_price,price,landed_cost,packaging_cost,delivery_subsidy,payment_fee_percent,sales_tax_percent,sales_tax_inclusive,finance_costs_verified')
      .order('name')
      .limit(5000),
    access.database.from('ledger_entries')
      .select('amount, account_id')
      .or('account_id.eq.2100,account_id.eq.2200')
      .limit(5000),
    access.database.from('reconciliation_staging')
      .select('is_matched, amount')
      .limit(5000),
    access.database.from('finance_expenses')
      .select('id,incurred_on,category,description,amount,payment_status,receipt_reference,created_by,created_at')
      .order('incurred_on', { ascending: false })
      .limit(1000),
    access.database.from('finance_refunds')
      .select('id,order_id,amount,provider_reference,reason,created_by,created_at')
      .order('created_at', { ascending: false })
      .limit(1000),
    access.database.from('finance_reconciliation_imports')
      .select('id,source,external_reference,amount,currency,imported_by,created_at,match:finance_reconciliation_matches(journal_transaction_id,matched_by,match_note,created_at)')
      .order('created_at', { ascending: false })
      .limit(1000)
  ]);

  const salesRows: Array<{ product_id: number | null; quantity: number | null; orders: { created_at: string } | Array<{ created_at: string }> | null }> = [];
  let salesHistoryError: string | null = null;
  let salesHistoryTruncated = false;
  const salesPageSize = 1000;
  for (let offset = 0; offset < 30_000; offset += salesPageSize) {
    const { data, error } = await access.database.from('order_items')
      .select('product_id,quantity,orders!inner(status,created_at)')
      .in('orders.status', ['Delivered', 'delivered', 'Completed', 'completed', 'Paid', 'paid'])
      .gte('orders.created_at', forecastFrom.toISOString())
      .lt('orders.created_at', forecastTo.toISOString())
      .order('created_at', { foreignTable: 'orders', ascending: false })
      .range(offset, offset + salesPageSize - 1);
    if (error) {
      salesHistoryError = migrationHint(error, 'supabase/FINANCE_ACCOUNTING_V1_MIGRATION.sql');
      console.error('[FinanceData] Could not load sales history:', error);
      break;
    }
    salesRows.push(...(data || []) as typeof salesRows);
    if (!data || data.length < salesPageSize) break;
    if (offset + salesPageSize >= 30_000) salesHistoryTruncated = true;
  }

  const months = Array.from({ length: 6 }, (_, index) => {
    const monthStart = new Date(Date.UTC(forecastFrom.getUTCFullYear(), forecastFrom.getUTCMonth() + index, 1));
    return `${monthStart.getUTCFullYear()}-${String(monthStart.getUTCMonth() + 1).padStart(2, '0')}`;
  });
  const productSales = new Map<number, Map<string, number>>();
  for (const row of salesRows) {
    const order = Array.isArray(row.orders) ? row.orders[0] : row.orders;
    const productId = Number(row.product_id);
    if (!Number.isSafeInteger(productId) || !order?.created_at) continue;
    const month = order.created_at.slice(0, 7);
    const history = productSales.get(productId) || new Map<string, number>();
    history.set(month, (history.get(month) || 0) + Math.max(0, Number(row.quantity) || 0));
    productSales.set(productId, history);
  }

  const productsWithLegacyCost = (products.data || []).map(product => ({
    ...product,
    landed_cost: product.landed_cost ?? (Number(product.cost_price) > 0 ? Number(product.cost_price) : null)
  }));
  const reconciliationMatches = new Map(
    (reconciliationImports.data || []).map(row => {
      const match = Array.isArray(row.match) ? row.match[0] || null : row.match;
      return [row.id, match];
    })
  );
  const imports = (reconciliationImports.data || []).map(row => ({
    ...row,
    match: reconciliationMatches.get(row.id) || null
  }));
  const migration = 'supabase/FINANCE_ACCOUNTING_V1_MIGRATION.sql';

  return NextResponse.json({
    ledger: ledger.data || [],
    journal: journal.data || [],
    journalTruncated: (journal.data || []).length === 5000,
    inventory: productsWithLegacyCost,
    taxEntries: taxEntries.data || [],
    reconciliation: reconciliation.data || [],
    expenses: expenses.data || [],
    refunds: refunds.data || [],
    reconciliationImports: imports,
    productSalesHistory: salesHistoryError ? [] : (products.data || []).map(product => ({
      product_id: product.id,
      months: months.map(month => ({ month, units: productSales.get(product.id)?.get(month) || 0 }))
    })),
    salesHistoryTruncated,
    canManageCostAssumptions: hasAdminPermission(access.session, 'can_manage_inventory'),
    canRecordFinance: hasAdminPermission(access.session, 'can_execute_payouts'),
    errors: {
      ledger: migrationHint(ledger.error, 'supabase/ORDER_FINANCIAL_LEDGER_MIGRATION.sql'),
      journal: migrationHint(journal.error, migration),
      inventory: migrationHint(products.error, migration),
      tax: migrationHint(taxEntries.error, 'supabase/ADMIN_DASHBOARD_RECOVERY_MIGRATION.sql'),
      reconciliation: migrationHint(reconciliation.error, 'supabase/ADMIN_DASHBOARD_RECOVERY_MIGRATION.sql'),
      expenses: migrationHint(expenses.error, migration),
      refunds: migrationHint(refunds.error, migration),
      reconciliationImports: migrationHint(reconciliationImports.error, migration),
      productSalesHistory: salesHistoryError
    }
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}

export async function PATCH(request: Request) {
  const access = await getFinanceAccess();
  if ('response' in access) return access.response;
  if (!hasAdminPermission(access.session, 'can_manage_inventory')) {
    return NextResponse.json({ error: 'Inventory management access is required to update product cost assumptions.' }, { status: 403 });
  }
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'A same-origin request is required.' }, { status: 403 });
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json() as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'A valid cost assumption payload is required.' }, { status: 400 });
  }
  const id = body.productId;
  if (!Number.isSafeInteger(id) || Number(id) < 1) {
    return NextResponse.json({ error: 'A valid product ID is required.' }, { status: 400 });
  }

  const numericFields = [
    'landedCost',
    'packagingCost',
    'deliverySubsidy',
    'paymentFeePercent',
    'salesTaxPercent'
  ] as const;
  const columnNames = {
    landedCost: 'landed_cost',
    packagingCost: 'packaging_cost',
    deliverySubsidy: 'delivery_subsidy',
    paymentFeePercent: 'payment_fee_percent',
    salesTaxPercent: 'sales_tax_percent'
  } as const;
  const payload: Record<string, number | null | boolean> = {};
  for (const field of numericFields) {
    const value = body[field];
    if (value === null) {
      payload[columnNames[field]] = null;
      continue;
    }
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > MAX_PRODUCT_COST) {
      return NextResponse.json({ error: `${field} must be a non-negative number within the supported range, or null if unknown.` }, { status: 400 });
    }
    if ((field === 'paymentFeePercent' || field === 'salesTaxPercent') && typeof value === 'number' && value > 100) {
      return NextResponse.json({ error: `${field} cannot exceed 100%.` }, { status: 400 });
    }
    payload[columnNames[field]] = value;
  }
  const salesTaxInclusive = body.salesTaxInclusive;
  if (typeof salesTaxInclusive !== 'boolean' && salesTaxInclusive !== null) {
    return NextResponse.json({ error: 'salesTaxInclusive must be true, false, or null when the tax setting is unknown.' }, { status: 400 });
  }
  payload.sales_tax_inclusive = salesTaxInclusive;
  const complete = numericFields.every(field => typeof body[field] === 'number')
    && typeof body.salesTaxInclusive === 'boolean';
  payload.finance_costs_verified = complete && body.markVerified === true;

  const { data, error } = await access.database.from('products')
    .update(payload)
    .eq('id', Number(id))
    .select('id')
    .maybeSingle();
  if (error) {
    console.error('[FinanceData] Could not update product cost assumptions:', error);
    return NextResponse.json({
      error: migrationHint(error, 'supabase/FINANCE_ACCOUNTING_V1_MIGRATION.sql') || 'Product cost assumptions could not be saved.'
    }, { status: 503 });
  }
  if (!data) return NextResponse.json({ error: 'Product not found.' }, { status: 404 });

  revalidatePath('/admin/finance');
  revalidatePath('/lord/finance');
  return NextResponse.json({ success: true, financeCostsVerified: payload.finance_costs_verified });
}
