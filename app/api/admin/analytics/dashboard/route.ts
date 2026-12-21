import { NextResponse } from 'next/server';
import { getAdminSession, hasAdminPermission } from '@/lib/adminAccess.server';
import { createServerSupabaseClient } from '@/lib/serverSupabase';

export const dynamic = 'force-dynamic';

type ProductSalesRow = {
  quantity: number | string | null;
  unit_price: number | string | null;
  products: {
    id: number | string;
    name: string;
    description: string | null;
    short_description: string | null;
    category: string | null;
    image_url: string | null;
  } | Array<{
    id: number | string;
    name: string;
    description: string | null;
    short_description: string | null;
    category: string | null;
    image_url: string | null;
  }> | null;
};

export async function GET() {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Admin access required.' }, { status: 401 });
  if (!hasAdminPermission(session, 'can_view_revenue')) {
    return NextResponse.json({ error: 'Analytics access requires revenue permission.' }, { status: 403 });
  }

  const database = createServerSupabaseClient();
  if (!database) return NextResponse.json({ error: 'Server-side analytics database access is not configured.' }, { status: 503 });

  const [orders, members, stock, preparing, runners, events] = await Promise.all([
    database.rpc('get_completed_order_summary'),
    database.from('profiles').select('id', { count: 'exact', head: true }),
    database.rpc('get_listed_price_stock_value'),
    database.from('orders').select('id', { count: 'exact', head: true }).in('status', ['Pending', 'Preparing']),
    database.from('rider_status').select('id', { count: 'exact', head: true }).neq('status', 'Offline'),
    database.from('analytics_events').select('id', { count: 'exact', head: true })
  ]);

  const productSales = new Map<number, {
    id: number;
    name: string;
    description: string | null;
    shortDescription: string | null;
    category: string | null;
    imageUrl: string | null;
    unitsSold: number;
    revenue: number;
  }>();
  let productSalesError: { code?: string; message: string } | null = null;
  for (let page = 0; ; page += 1) {
    const { data, error } = await database
      .from('order_items')
      .select('quantity,unit_price,products!inner(id,name,description,short_description,category,image_url),orders!inner(status)')
      .or('status.ilike.paid,status.ilike.delivered', { foreignTable: 'orders' })
      .not('product_id', 'is', null)
      .order('id', { ascending: true })
      .range(page * 500, page * 500 + 499);

    if (error) {
      productSalesError = error;
      break;
    }

    const rows = (data || []) as ProductSalesRow[];
    for (const row of rows) {
      const product = Array.isArray(row.products) ? row.products[0] : row.products;
      if (!product) continue;

      const quantity = Number(row.quantity);
      const unitPrice = Number(row.unit_price);
      if (!Number.isSafeInteger(quantity) || quantity < 1 || !Number.isFinite(unitPrice) || unitPrice < 0) continue;

      const id = Number(product.id);
      if (!Number.isSafeInteger(id) || id < 1) continue;
      const current = productSales.get(id);
      productSales.set(id, {
        id,
        name: product.name,
        description: product.description,
        shortDescription: product.short_description,
        category: product.category,
        imageUrl: product.image_url,
        unitsSold: (current?.unitsSold || 0) + quantity,
        revenue: (current?.revenue || 0) + quantity * unitPrice
      });
    }
    if (rows.length < 500) break;
  }
  const topProducts = [...productSales.values()]
    .sort((a, b) => b.revenue - a.revenue || b.unitsSold - a.unitsSold)
    .slice(0, 10);

  const problems: string[] = [];
  const noteProblem = (label: string, error: { code?: string; message: string } | null) => {
    if (!error) return;
    const migrationIsMissing = error.code === '42883' || error.code === 'PGRST202' || error.code === '42P01'
      || error.code === 'PGRST204' || error.code === 'PGRST205';
    const migrationHint = label === 'Product performance'
      ? 'apply supabase/ANALYTICS_PRODUCT_DESCRIPTIONS_MIGRATION.sql and verify the products/order_items schema'
      : 'run supabase/ADMIN_DASHBOARD_RECOVERY_MIGRATION.sql and its documented prerequisites';
    problems.push(`${label}: ${migrationIsMissing ? migrationHint : error.message}`);
  };
  noteProblem('Completed sales', orders.error);
  noteProblem('Member count', members.error);
  noteProblem('Stock value', stock.error);
  noteProblem('Preparing orders', preparing.error);
  noteProblem('Active riders', runners.error);
  noteProblem('Analytics events', events.error);
  noteProblem('Product performance', productSalesError);

  const orderSummary = Array.isArray(orders.data) ? orders.data[0] : null;
  const revenue = orderSummary ? Number(orderSummary.total_revenue) : null;
  const orderCount = orderSummary ? Number(orderSummary.order_count) : null;
  return NextResponse.json({
    stats: {
      totalRevenue: orders.error ? null : revenue,
      activeUsers: members.error ? null : members.count,
      conversionRate: null,
      avgOrderValue: orders.error || orderCount === null ? null : orderCount > 0 ? Math.round((revenue || 0) / orderCount) : 0,
      inventoryValue: stock.error || stock.data === null ? null : Number(stock.data),
      activeRunners: runners.error ? null : runners.count,
      preparingOrders: preparing.error ? null : preparing.count,
      totalSignals: events.error ? null : events.count
    },
    topProducts: productSalesError ? [] : topProducts,
    productSalesAvailable: !productSalesError,
    problems
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}
