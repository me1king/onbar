import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import {
  isValidOrderChatCursor,
  normalizeOrderChatMessage,
  ORDER_CHAT_PAGE_SIZE
} from '@/lib/orderChat.mjs';
import { findMerchantStaffMembership } from '@/lib/merchantStaff.server';

export const dynamic = 'force-dynamic';

type ChatRole = 'customer' | 'merchant';
type Merchant = { id: string; business_name: string };
type ChatAccess = {
  database: SupabaseClient;
  user: User;
  orderId: number;
  customerUserId: string;
  role: ChatRole;
  application: Merchant;
};
type AccessResult = ChatAccess | { error: NextResponse };
type TraceRow = {
  merchant_product_batches?: { application_id?: string } | { application_id?: string }[] | null;
};

function isPositiveInteger(value: string | null): value is string {
  return value !== null && /^[1-9]\d{0,15}$/.test(value) && Number.isSafeInteger(Number(value));
}

function isUuid(value: string | null): value is string {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function getError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

async function getDatabaseAndUser(
  request: Request
): Promise<{ error: NextResponse } | { database: SupabaseClient; user: User }> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const publicKey = (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )?.trim();
  if (!url || !serviceKey || !publicKey) {
    return { error: getError('Order chat is temporarily unavailable.', 503) };
  }

  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return { error: getError('Sign in to open this order chat.', 401) };

  const options = { auth: { autoRefreshToken: false, persistSession: false } };
  const auth = createClient(url, publicKey, options);
  const { data: { user }, error } = await auth.auth.getUser(token);
  if (error || !user) return { error: getError('Your sign-in has expired.', 401) };

  return { database: createClient(url, serviceKey, options), user };
}

async function getTracedMerchants(database: SupabaseClient, orderId: number) {
  const { data, error } = await database
    .from('merchant_order_item_trace')
    .select('merchant_product_batches!inner(application_id), order_items!inner(order_id)')
    .eq('order_items.order_id', orderId);
  if (error) return { merchants: [] as Merchant[], error };

  const applicationIds = [...new Set((data || []).flatMap((row: TraceRow) => {
    const batches = Array.isArray(row.merchant_product_batches)
      ? row.merchant_product_batches
      : row.merchant_product_batches ? [row.merchant_product_batches] : [];
    return batches.map(batch => batch.application_id).filter((id): id is string => Boolean(id));
  }))];
  if (!applicationIds.length) return { merchants: [], error: null };

  const { data: merchants, error: merchantError } = await database
    .from('merchant_applications')
    .select('id, business_name')
    .in('id', applicationIds);
  return { merchants: (merchants || []) as Merchant[], error: merchantError };
}

async function getChatAccess(
  request: Request,
  orderId: number,
  applicationId: string | null
): Promise<AccessResult> {
  const identity = await getDatabaseAndUser(request);
  if ('error' in identity) return { error: identity.error };
  const { database, user } = identity;

  const { data: order, error: orderError } = await database
    .from('orders')
    .select('id, user_id')
    .eq('id', orderId)
    .maybeSingle();
  if (orderError) {
    console.error('[OrderChat] Could not verify order access:', orderError);
    return { error: getError('Order chat access could not be verified.', 503) };
  }
  if (!order?.user_id) return { error: getError('This order chat is not available.', 404) };

  const { merchants, error: traceError } = await getTracedMerchants(database, orderId);
  if (traceError) {
    console.error('[OrderChat] Could not load merchant trace:', traceError);
    return { error: getError('Order chat access could not be verified.', 503) };
  }

  if (order.user_id === user.id) {
    if (!applicationId) return { error: getError('Choose a merchant for this order chat.', 400) };
    const application = merchants.find(merchant => merchant.id === applicationId);
    if (!application) return { error: getError('This order chat is not available.', 404) };
    return { database, user, orderId, customerUserId: order.user_id, role: 'customer', application };
  }

  if (!applicationId) return { error: getError('This order chat is not available.', 404) };
  const application = merchants.find(merchant => merchant.id === applicationId);
  if (!application) return { error: getError('This order chat is not available.', 404) };

  const { data: merchantAccount, error: merchantError } = await database
    .from('merchant_applications')
    .select('id, account_user_id, email')
    .eq('id', applicationId)
    .maybeSingle();
  if (merchantError) {
    console.error('[OrderChat] Could not verify merchant access:', merchantError);
    return { error: getError('Order chat access could not be verified.', 503) };
  }
  const confirmedEmail = user.email && user.email_confirmed_at
    ? user.email.trim().toLowerCase()
    : null;
  let hasStaffAccess = false;
  if (merchantAccount?.account_user_id !== user.id
    && !(confirmedEmail && merchantAccount?.email?.trim().toLowerCase() === confirmedEmail)) {
    try {
      hasStaffAccess = Boolean(await findMerchantStaffMembership(
        database,
        applicationId,
        user.id,
        confirmedEmail
      ));
    } catch (staffError) {
      console.error('[OrderChat] Could not verify merchant staff access:', staffError);
      return { error: getError('Merchant chat access could not be verified.', 503) };
    }
  }
  const ownsApplication = merchantAccount?.account_user_id === user.id
    || Boolean(confirmedEmail && merchantAccount?.email?.trim().toLowerCase() === confirmedEmail);
  if (!ownsApplication && !hasStaffAccess) return { error: getError('This order chat is not available.', 404) };

  return { database, user, orderId, customerUserId: order.user_id, role: 'merchant', application };
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const rawOrderId = url.searchParams.get('orderId');
  const rawApplicationId = url.searchParams.get('applicationId');
  const beforeId = url.searchParams.get('beforeId');
  if (!isPositiveInteger(rawOrderId)) return getError('Choose a valid order.', 400);
  if (rawApplicationId !== null && !isUuid(rawApplicationId)) return getError('Choose a valid merchant.', 400);
  if (beforeId !== null && !isValidOrderChatCursor(beforeId)) return getError('Choose a valid message cursor.', 400);

  const orderId = Number(rawOrderId);
  if (!rawApplicationId) {
    const identity = await getDatabaseAndUser(request);
    if ('error' in identity) return identity.error;
    const { data: order, error: orderError } = await identity.database
      .from('orders')
      .select('id, user_id')
      .eq('id', orderId)
      .maybeSingle();
    if (orderError) {
      console.error('[OrderChat] Could not verify order access:', orderError);
      return getError('Order chat access could not be verified.', 503);
    }
    if (!order || order.user_id !== identity.user.id) return getError('This order chat is not available.', 404);
    const { merchants, error } = await getTracedMerchants(identity.database, orderId);
    if (error) {
      console.error('[OrderChat] Could not load merchant trace:', error);
      return getError('Order chat access could not be verified.', 503);
    }
    return NextResponse.json({ merchants }, { headers: { 'Cache-Control': 'no-store' } });
  }

  const access = await getChatAccess(request, orderId, rawApplicationId);
  if ('error' in access) return access.error;

  let query = access.database.from('order_chat_messages')
    .select('id, author_role, body, created_at')
    .eq('order_id', access.orderId)
    .eq('application_id', access.application.id)
    .eq('customer_user_id', access.customerUserId);
  if (beforeId) query = query.lt('id', beforeId);
  const { data, error } = await query
    .order('id', { ascending: false })
    .limit(ORDER_CHAT_PAGE_SIZE + 1);
  if (error) {
    console.error('[OrderChat] Could not load messages:', error);
    return getError('Messages could not be loaded.', 503);
  }

  const hasMore = (data || []).length > ORDER_CHAT_PAGE_SIZE;
  const page = (data || []).slice(0, ORDER_CHAT_PAGE_SIZE).reverse();
  const messages = page.map((message: { id: number | string; author_role: ChatRole; body: string; created_at: string }) => ({
    id: String(message.id),
    authorRole: message.author_role,
    body: message.body,
    createdAt: message.created_at
  }));
  return NextResponse.json({
    orderId: access.orderId,
    role: access.role,
    merchant: access.application,
    messages,
    hasMore,
    nextCursor: hasMore && messages.length ? messages[0].id : null
  }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return getError('Message details must be a JSON object.', 400);
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return getError('Message details must be valid JSON.', 400);
  }

  const orderId = typeof body.orderId === 'number' && Number.isSafeInteger(body.orderId)
    ? body.orderId
    : Number(body.orderId);
  const applicationId = typeof body.applicationId === 'string' ? body.applicationId : null;
  if (!Number.isSafeInteger(orderId) || orderId < 1 || !isUuid(applicationId)) {
    return getError('Choose a valid order and merchant.', 400);
  }

  const access = await getChatAccess(request, orderId, applicationId);
  if ('error' in access) return access.error;

  const message = normalizeOrderChatMessage({
    role: access.role,
    text: body.text,
    templateId: body.templateId
  });
  if (!message) return getError('Enter a message or choose a valid quick reply (up to 1,000 characters).', 400);

  const { data, error } = await access.database
    .from('order_chat_messages')
    .insert({
      order_id: access.orderId,
      application_id: access.application.id,
      customer_user_id: access.customerUserId,
      author_user_id: access.user.id,
      author_role: access.role,
      body: message
    })
    .select('id, author_role, body, created_at')
    .single();
  if (error || !data) {
    console.error('[OrderChat] Could not save message:', error);
    return getError('Your message could not be sent. Please try again.', 503);
  }

  return NextResponse.json({
    message: {
      id: String(data.id),
      authorRole: data.author_role,
      body: data.body,
      createdAt: data.created_at
    }
  }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
}
