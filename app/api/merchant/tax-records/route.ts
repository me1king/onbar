import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

function getConfiguration() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const publicKey = (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )?.trim();
  return url && serviceKey && publicKey ? { url, serviceKey, publicKey } : null;
}

function unavailable(error?: { message?: string }) {
  if (error) console.error('[MerchantTaxRecords] Records request failed:', error);
  return NextResponse.json({
    error: !error || /merchant_fulfillment_events|merchant_expense_entries|schema cache|does not exist/i.test(error.message || '')
      ? 'Internal tax records are not installed. Apply the merchant operations and expense ledger migrations.'
      : 'Internal tax records could not be loaded.'
  }, { status: 503 });
}

export async function GET(request: Request) {
  const configuration = getConfiguration();
  if (!configuration) return unavailable();
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return NextResponse.json({ error: 'Sign in to view business records.' }, { status: 401 });
  const auth = createClient(configuration.url, configuration.publicKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  const { data: authData, error: authError } = await auth.auth.getUser(token);
  if (authError || !authData.user?.email || !(authData.user.email_confirmed_at || authData.user.confirmed_at)) {
    return NextResponse.json({ error: 'A verified merchant account is required.' }, { status: 401 });
  }
  const database = createClient(configuration.url, configuration.serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  const email = authData.user.email.trim().toLowerCase();
  const { data: locations, error: locationsError } = await database.from('merchant_applications')
    .select('id,business_name,trading_name')
    .eq('email', email)
    .eq('status', 'approved')
    .order('business_name');
  if (locationsError) return unavailable(locationsError);

  const since = new Date();
  since.setUTCDate(since.getUTCDate() - 365);
  const start = since.toISOString();
  const ids = (locations || []).map(location => location.id);
  if (!ids.length) return NextResponse.json({ locations: [], sales: [], expenses: [], periodStart: start }, {
    headers: { 'Cache-Control': 'private, no-store, max-age=0' }
  });

  const { data: fulfillment, error: fulfillmentError } = await database.from('merchant_fulfillment_events')
    .select('application_id,order_id,created_at')
    .in('application_id', ids)
    .gte('created_at', start)
    .order('created_at', { ascending: false })
    .limit(20000);
  if (fulfillmentError) return unavailable(fulfillmentError);
  const orderLocation = new Map<number, string>();
  for (const event of fulfillment || []) {
    if (!orderLocation.has(Number(event.order_id))) orderLocation.set(Number(event.order_id), event.application_id);
  }

  const orderIds = [...orderLocation.keys()];
  const orderBatches: number[][] = [];
  for (let index = 0; index < orderIds.length; index += 500) {
    orderBatches.push(orderIds.slice(index, index + 500));
  }
  const [orderResults, expensesResult] = await Promise.all([
    Promise.all(orderBatches.map(batch => database.from('orders')
      .select('id,total_price,status,payment_verified_at,created_at')
      .in('id', batch)
      .limit(batch.length))),
    database.from('merchant_expense_entries')
      .select('id,application_id,incurred_on,category,description,amount_ksh,receipt_reference')
      .in('application_id', ids)
      .gte('incurred_on', start.slice(0, 10))
      .order('incurred_on', { ascending: false })
      .limit(10000)
  ]);
  const orderError = orderResults.find(result => result.error)?.error;
  if (orderError || expensesResult.error) return unavailable(orderError || expensesResult.error!);
  const orders = orderResults.flatMap(result => result.data || []);
  const sales = orders
    .filter(order => ['paid', 'delivered'].includes(String(order.status || '').trim().toLowerCase()))
    .map(order => ({
      applicationId: orderLocation.get(Number(order.id)) || '',
      reference: `OB-${order.id}`,
      occurredAt: order.payment_verified_at || order.created_at,
      totalKsh: Number(order.total_price)
    }))
    .filter(order => order.applicationId && Number.isFinite(order.totalKsh))
    .sort((left, right) => right.occurredAt.localeCompare(left.occurredAt));
  return NextResponse.json({
    locations: locations || [],
    sales,
    expenses: expensesResult.data || [],
    periodStart: start,
    truncated: (fulfillment?.length || 0) === 20000 || (expensesResult.data?.length || 0) === 10000
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}
