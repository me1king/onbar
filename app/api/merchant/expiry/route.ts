import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { isSameOriginRequest } from '@/lib/adminAccess.server';
import { findMerchantStaffMembership } from '@/lib/merchantStaff.server';
import { buildMerchantExpiryLots } from '@/lib/merchantExpiryWaste.mjs';

export const dynamic = 'force-dynamic';

type Account = {
  database: SupabaseClient;
  user: { id: string; email?: string; email_confirmed_at?: string; confirmed_at?: string; phone_confirmed_at?: string };
  email: string | null;
  actor: string;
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
    return { response: NextResponse.json({ error: 'Merchant expiry tracking is not configured.' }, { status: 503 }) };
  }
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return { response: NextResponse.json({ error: 'Sign in to manage merchant inventory.' }, { status: 401 }) };
  const { data, error } = await clients.auth.auth.getUser(token);
  const user = data.user;
  const email = user?.email && (user.email_confirmed_at || user.confirmed_at)
    ? user.email.trim().toLowerCase()
    : null;
  if (error || !user || (!email && !user.phone_confirmed_at)) {
    return { response: NextResponse.json({ error: 'A verified merchant account is required.' }, { status: 401 }) };
  }
  return {
    database: clients.database,
    user,
    email,
    actor: email || `account:${user.id}`
  } satisfies Account;
}

function unavailable(error: { code?: string; message?: string }) {
  console.error('[MerchantExpiry] Expiry request failed:', error);
  const schemaMissing = /merchant_product_batches|merchant_inventory_movements|merchant_product_stock_summary|merchant_batch_holds|merchant_expiry_actions|schema cache|does not exist/i
    .test(error.message || '');
  return NextResponse.json({
    error: schemaMissing
      ? 'Expiry and waste tracking is not installed. Apply MERCHANT_OPERATIONS_MIGRATION.sql, MERCHANT_STOCK_COUNTS_MIGRATION.sql, then MERCHANT_EXPIRY_WASTE_MIGRATION.sql.'
      : 'Merchant expiry records could not be loaded.'
  }, { status: 503 });
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function localToday() {
  return new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function addDays(date: string, days: number) {
  const result = new Date(`${date}T00:00:00.000Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

async function readPages<T>(
  fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { code?: string; message?: string } | null }>
) {
  const rows: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await fetchPage(from, from + 999);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < 1000) return rows;
  }
}

async function readByBatchIds<T>(
  ids: string[],
  fetchPage: (batchIds: string[], from: number, to: number) => PromiseLike<{ data: T[] | null; error: { code?: string; message?: string } | null }>
) {
  const rows: T[] = [];
  for (let start = 0; start < ids.length; start += 100) {
    const batchIds = ids.slice(start, start + 100);
    rows.push(...await readPages((from, to) => fetchPage(batchIds, from, to)));
  }
  return rows;
}

async function getAuthorizedLocation(account: Account, applicationId: string) {
  const { data: location, error } = await account.database
    .from('merchant_applications')
    .select('id,business_name,trading_name,status,email,account_user_id')
    .eq('id', applicationId)
    .eq('status', 'approved')
    .maybeSingle();
  if (error) throw error;
  if (!location) return null;
  if (location.account_user_id === account.user.id
    || (account.email && location.email?.trim().toLowerCase() === account.email)) {
    return location;
  }
  const membership = await findMerchantStaffMembership(
    account.database,
    applicationId,
    account.user.id,
    account.email
  );
  return membership && ['owner', 'manager'].includes(membership.role) ? location : null;
}

async function listAuthorizedLocations(account: Account) {
  const ownerQueries = [
    account.database.from('merchant_applications')
      .select('id,business_name,trading_name,status')
      .eq('status', 'approved')
      .eq('account_user_id', account.user.id)
  ];
  if (account.email) {
    ownerQueries.push(account.database.from('merchant_applications')
      .select('id,business_name,trading_name,status')
      .eq('status', 'approved')
      .eq('email', account.email));
  }
  const ownerResults = await Promise.all(ownerQueries);
  const ownerError = ownerResults.find(result => result.error)?.error;
  if (ownerError) throw ownerError;
  const locationMap = new Map((ownerResults.flatMap(result => result.data || []))
    .map(location => [location.id, location]));

  const membershipQueries = [
    account.database.from('merchant_staff_memberships')
      .select('application_id')
      .eq('user_id', account.user.id)
      .eq('status', 'active')
      .in('role', ['owner', 'manager'])
  ];
  if (account.email) {
    membershipQueries.push(account.database.from('merchant_staff_memberships')
      .select('application_id')
      .eq('email', account.email)
      .eq('status', 'active')
      .or(`user_id.is.null,user_id.eq.${account.user.id}`)
      .in('role', ['owner', 'manager']));
  }
  const membershipResults = await Promise.all(membershipQueries);
  const membershipError = membershipResults.find(result => result.error)?.error;
  if (membershipError && !/merchant_staff_memberships|schema cache|does not exist/i.test(membershipError.message || '')) {
    throw membershipError;
  }
  const membershipIds = membershipResults.flatMap(result => result.data || [])
    .map(row => row.application_id);
  if (membershipIds.length) {
    const { data, error } = await account.database.from('merchant_applications')
      .select('id,business_name,trading_name,status')
      .eq('status', 'approved')
      .in('id', [...new Set(membershipIds)]);
    if (error) throw error;
    for (const location of data || []) locationMap.set(location.id, location);
  }
  return [...locationMap.values()].sort((left, right) =>
    String(left.trading_name || left.business_name).localeCompare(String(right.trading_name || right.business_name)));
}

export async function GET(request: Request) {
  const account = await getAccount(request);
  if ('response' in account) return account.response;
  try {
    const url = new URL(request.url);
    const requestedApplicationId = url.searchParams.get('applicationId');
    const parsedWindow = Number(url.searchParams.get('windowDays') || 30);
    if (!Number.isInteger(parsedWindow) || parsedWindow < 1 || parsedWindow > 90) {
      return NextResponse.json({ error: 'Expiry window must be between 1 and 90 days.' }, { status: 400 });
    }

    const locations = await listAuthorizedLocations(account);
    const selectedLocation = requestedApplicationId
      ? locations.find(location => location.id === requestedApplicationId)
      : locations[0];
    if (requestedApplicationId && !selectedLocation) {
      return NextResponse.json({ error: 'That approved business location is not linked to your account.' }, { status: 403 });
    }
    if (!selectedLocation) {
      return NextResponse.json({ locations: [], applicationId: null, lots: [], actions: [], today: localToday() }, {
        headers: { 'Cache-Control': 'private, no-store, max-age=0' }
      });
    }

    const today = localToday();
    const windowEnd = addDays(today, parsedWindow);
    const [batches, summaryResult, actionsResult] = await Promise.all([
      readPages((from, to) => account.database.from('merchant_product_batches')
        .select('id,application_id,product_id,lot_code,supplier_name,received_at,expiry_at,quantity_received')
        .eq('application_id', selectedLocation.id)
        .not('expiry_at', 'is', null)
        .lte('expiry_at', windowEnd)
        .order('expiry_at', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to)),
      account.database.from('merchant_product_stock_summary')
        .select('application_id,product_id,available_quantity')
        .eq('application_id', selectedLocation.id),
      account.database.from('merchant_expiry_actions')
        .select('id,batch_id,action_type,on_hand_quantity,quantity,markdown_percent,movement_id,actor,reason,created_at')
        .eq('application_id', selectedLocation.id)
        .order('created_at', { ascending: false })
        .limit(100)
    ]);
    if (summaryResult.error) throw summaryResult.error;
    if (actionsResult.error) throw actionsResult.error;

    const batchIds = batches.map(batch => batch.id);
    const productIds = [...new Set(batches.map(batch => batch.product_id))];
    const [movements, holds, productsResult] = await Promise.all([
      readByBatchIds(batchIds, (ids, from, to) => account.database.from('merchant_inventory_movements')
        .select('batch_id,quantity_delta')
        .in('batch_id', ids)
        .order('id', { ascending: true })
        .range(from, to)),
      readByBatchIds(batchIds, (ids, from, to) => account.database.from('merchant_batch_holds')
        .select('batch_id,released_at')
        .in('batch_id', ids)
        .is('released_at', null)
        .order('id', { ascending: true })
        .range(from, to)),
      productIds.length
        ? account.database.from('products')
          .select('id,name,sku,price,cost_price')
          .in('id', productIds)
        : Promise.resolve({ data: [], error: null })
    ]);
    if (productsResult.error) throw productsResult.error;
    const lots = buildMerchantExpiryLots({
      batches,
      movements,
      holds,
      products: productsResult.data || [],
      stockSummaries: summaryResult.data || [],
      today,
      windowEnd
    });

    return NextResponse.json({
      locations,
      applicationId: selectedLocation.id,
      lots,
      actions: actionsResult.data || [],
      today,
      windowEnd,
      windowDays: parsedWindow
    }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
  } catch (error) {
    return unavailable(error as { code?: string; message?: string });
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
    return NextResponse.json({ error: 'Send a valid expiry action.' }, { status: 400 });
  }

  const applicationId = body.applicationId;
  const batchId = body.batchId;
  const actionType = body.actionType;
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  const quantity = body.quantity === undefined || body.quantity === null ? null : Number(body.quantity);
  const markdownPercent = body.markdownPercent === undefined || body.markdownPercent === null
    ? null
    : Number(body.markdownPercent);
  if (!isUuid(applicationId) || !isUuid(batchId)
    || !['markdown_suggestion', 'write_off'].includes(String(actionType))
    || reason.length < 5 || reason.length > 500) {
    return NextResponse.json({ error: 'Check the location, lot, action, and reason.' }, { status: 400 });
  }
  if (actionType === 'write_off'
    ? !Number.isSafeInteger(quantity) || Number(quantity) < 1 || Number(quantity) > 1000000 || markdownPercent !== null
    : quantity !== null || !Number.isFinite(markdownPercent) || Number(markdownPercent) <= 0 || Number(markdownPercent) > 90) {
    return NextResponse.json({ error: actionType === 'write_off'
      ? 'Write-off quantity must be a positive whole number.'
      : 'Markdown suggestion must be between 0 and 90 percent.' }, { status: 400 });
  }

  try {
    const location = await getAuthorizedLocation(account, applicationId);
    if (!location) {
      return NextResponse.json({ error: 'That approved business location is not linked to your merchant account.' }, { status: 403 });
    }
    const { data, error } = await account.database.rpc('record_merchant_expiry_action', {
      p_application_id: applicationId,
      p_batch_id: batchId,
      p_action_type: actionType,
      p_quantity: quantity,
      p_markdown_percent: markdownPercent,
      p_reason: reason,
      p_actor: account.actor
    });
    if (error) {
      if (/exceeds the lot stock|no remaining stock|on hold|changed|insufficient|only available for unexpired/i.test(error.message || '')) {
        return NextResponse.json({ error: error.message }, { status: 409 });
      }
      if (/valid positive write-off|markdown suggestion|recorded selling price|recorded unit cost|approved merchant expiry lot|expiry lot|required/i.test(error.message || '')) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }
      return unavailable(error);
    }
    return NextResponse.json({ action: data }, {
      status: 201,
      headers: { 'Cache-Control': 'private, no-store, max-age=0' }
    });
  } catch (error) {
    return unavailable(error as { code?: string; message?: string });
  }
}
