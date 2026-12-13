import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { summarizeMerchantOrderReconciliation } from '@/lib/merchantReconciliation.mjs';

export const dynamic = 'force-dynamic';

type User = { id: string; email: string };
type QueryError = { code?: string; message?: string };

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
    return { response: NextResponse.json({ error: 'Merchant reconciliation is not configured.' }, { status: 503 }) };
  }
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return { response: NextResponse.json({ error: 'Sign in to view order reconciliation.' }, { status: 401 }) };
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

async function getOwnedLocations(database: SupabaseClient, user: User) {
  const [byUser, byEmail] = await Promise.all([
    database.from('merchant_applications')
      .select('id,business_name,trading_name')
      .eq('account_user_id', user.id)
      .eq('status', 'approved')
      .order('business_name'),
    database.from('merchant_applications')
      .select('id,business_name,trading_name')
      .eq('email', user.email)
      .eq('status', 'approved')
      .order('business_name')
  ]);
  if (byUser.error) throw byUser.error;
  if (byEmail.error) throw byEmail.error;
  return [...new Map([...(byUser.data || []), ...(byEmail.data || [])]
    .map(location => [location.id, location])).values()];
}

async function readInChunks<T>(
  ids: Array<string | number>,
  load: (chunk: Array<string | number>) => PromiseLike<{ data: T[] | null; error: QueryError | null }>
) {
  const rows: T[] = [];
  for (let index = 0; index < ids.length; index += 100) {
    const { data, error } = await load(ids.slice(index, index + 100));
    if (error) throw error;
    rows.push(...(data || []));
  }
  return rows;
}

function isMissingOptionalTable(error: QueryError) {
  return ['42P01', 'PGRST205', 'PGRST202'].includes(error.code || '')
    || /schema cache|relation .* does not exist|could not find the table/i.test(error.message || '');
}

function unavailable(error: unknown) {
  const queryError = error as QueryError;
  console.error('[MerchantReconciliation] Could not load merchant order reconciliation:', error);
  const missingOperations = ['42P01', 'PGRST205'].includes(queryError?.code || '')
    && /merchant_(applications|product_batches|order_item_trace|fulfillment_events)/i.test(queryError?.message || '');
  return NextResponse.json({
    error: missingOperations
      ? 'Merchant order traceability is not installed yet. Apply supabase/MERCHANT_OPERATIONS_MIGRATION.sql.'
      : 'Order reconciliation could not be loaded. Please try again.'
  }, { status: 503 });
}

export async function GET(request: Request) {
  const account = await getAccount(request);
  if ('response' in account) return account.response;

  try {
    const locations = await getOwnedLocations(account.database, account.user);
    const applicationId = new URL(request.url).searchParams.get('applicationId') || '';
    if (!applicationId) {
      return NextResponse.json({ locations, orders: [] }, {
        headers: { 'Cache-Control': 'private, no-store, max-age=0' }
      });
    }
    const location = locations.find(item => item.id === applicationId);
    if (!location) {
      return NextResponse.json({ error: 'That approved business location is not linked to your owner account.' }, { status: 403 });
    }

    const { data: events, error: eventsError } = await account.database
      .from('merchant_fulfillment_events')
      .select('order_id,occurred_at')
      .eq('application_id', location.id)
      .eq('event_type', 'delivered')
      .order('occurred_at', { ascending: false })
      .limit(5000);
    if (eventsError) throw eventsError;
    const orderIds = [...new Set((events || []).map(event => Number(event.order_id))
      .filter(id => Number.isSafeInteger(id) && id > 0))];
    if (!orderIds.length) {
      return NextResponse.json({ locations, orders: [], truncated: (events || []).length === 5000 }, {
        headers: { 'Cache-Control': 'private, no-store, max-age=0' }
      });
    }

    const { data: batches, error: batchesError } = await account.database
      .from('merchant_product_batches')
      .select('id')
      .eq('application_id', location.id);
    if (batchesError) throw batchesError;
    const batchIds = (batches || []).map(batch => batch.id);
    const traces = batchIds.length
      ? await readInChunks<{ order_item_id: number; quantity: number }>(batchIds, chunk => account.database
        .from('merchant_order_item_trace')
        .select('order_item_id,quantity')
        .in('batch_id', chunk))
      : [];
    const tracedQuantityByItem = new Map<number, number>();
    for (const trace of traces) {
      const itemId = Number(trace.order_item_id);
      tracedQuantityByItem.set(itemId, (tracedQuantityByItem.get(itemId) || 0) + Number(trace.quantity || 0));
    }
    const itemIds = [...tracedQuantityByItem.keys()];
    const itemData = itemIds.length
      ? await readInChunks<{ id: number; order_id: number; unit_price: number }>(itemIds, chunk => account.database
        .from('order_items')
        .select('id,order_id,unit_price')
        .in('id', chunk))
      : [];
    const items = itemData.map(item => ({
      order_id: Number(item.order_id),
      unit_price: Number(item.unit_price),
      merchant_quantity: tracedQuantityByItem.get(Number(item.id)) || 0
    }));

    const orders = await readInChunks<{
      id: number;
      status: string | null;
      payment_method: string | null;
      payment_verified_at: string | null;
      total_price: number | string | null;
    }>(orderIds, chunk => account.database.from('orders')
      .select('id,status,payment_method,payment_verified_at,total_price')
      .in('id', chunk));
    const validOrderIds = orders.map(order => Number(order.id));

    let refunds: Array<{ order_id: number; amount: number | string }> = [];
    let refundsAvailable = true;
    if (validOrderIds.length) {
      try {
        refunds = await readInChunks(validOrderIds, chunk => account.database.from('finance_refunds')
          .select('order_id,amount')
          .in('order_id', chunk));
      } catch (error) {
        if (!isMissingOptionalTable(error as QueryError)) throw error;
        refundsAvailable = false;
      }
    }

    let fees: Array<{ order_id: number; amount: number }> = [];
    let feesAvailable = true;
    if (validOrderIds.length) {
      try {
        const transactions = await readInChunks<{
          id: string;
          reference_id: string;
        }>(validOrderIds, chunk => account.database.from('finance_journal_transactions')
          .select('id,reference_id')
          .eq('reference_type', 'ORDER')
          .in('reference_id', chunk.map(String)));
        if (transactions.length) {
          const transactionById = new Map(transactions.map(transaction => [
            transaction.id,
            Number(transaction.reference_id)
          ]));
          const lines = await readInChunks<{
            transaction_id: string;
            debit: number | string;
            credit: number | string;
          }>(
            transactions.map(transaction => transaction.id),
            chunk => account.database.from('finance_journal_lines')
              .select('transaction_id,debit,credit')
              .eq('account_code', 'PAYMENT_GATEWAY_FEES')
              .in('transaction_id', chunk)
          );
          fees = lines.map(line => ({
            order_id: transactionById.get(line.transaction_id) || 0,
            amount: Number(line.debit || 0) - Number(line.credit || 0)
          })).filter(fee => fee.order_id > 0 && fee.amount > 0);
        }
      } catch (error) {
        if (!isMissingOptionalTable(error as QueryError)) throw error;
        feesAvailable = false;
      }
    }

    const reconciledOrders = summarizeMerchantOrderReconciliation({
      events: events || [],
      orders,
      items,
      refunds,
      fees,
      refundsAvailable,
      feesAvailable
    });
    return NextResponse.json({
      locations,
      selectedLocation: location,
      orders: reconciledOrders,
      truncated: (events || []).length === 5000,
      evidenceNote: 'Order payment and journal evidence are not merchant payout confirmation. No merchant payout ledger is connected.'
    }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
  } catch (error) {
    return unavailable(error);
  }
}
