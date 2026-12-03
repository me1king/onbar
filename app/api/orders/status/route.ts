import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const publicKey = (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )?.trim();
  if (!url || !serviceKey || !publicKey) {
    return NextResponse.json({ error: 'Order status is not configured.' }, { status: 503 });
  }

  const database = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  const params = new URL(request.url).searchParams;
  const orderId = Number(params.get('id'));
  const sessionId = params.get('sessionId')?.trim() || '';
  const includeItems = params.get('includeItems') === 'true';
  if (!Number.isSafeInteger(orderId) || orderId <= 0 || sessionId.length > 160) {
    return NextResponse.json({ error: 'A valid order is required.' }, { status: 400 });
  }

  let authenticatedUserId: string | null = null;
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (token) {
    const auth = createClient(url, publicKey, {
      auth: { autoRefreshToken: false, persistSession: false }
    });
    const { data, error } = await auth.auth.getUser(token);
    if (!error && data.user) authenticatedUserId = data.user.id;
  }

  const { data: order, error } = await database
    .from('orders')
    .select('id, customer_name, customer_phone, total_price, status, payment_method, checkout_request_id, delivery_area, created_at, note, gift_message, user_id, session_id')
    .eq('id', orderId)
    .maybeSingle();
  if (error) {
    console.error('[OrderStatus] Could not load order:', error);
    return NextResponse.json({ error: 'Order status could not be loaded.' }, { status: 503 });
  }

  const isOwner = order && (
    (authenticatedUserId && order.user_id === authenticatedUserId)
    || (sessionId && order.session_id === sessionId)
  );
  if (!isOwner || !order) {
    return NextResponse.json({ error: 'Order not found.' }, { status: 404 });
  }

  let paymentReceipt: string | null = null;
  if (order.payment_method === 'Daraja' && ['Paid', 'Processing', 'Packed', 'Dispatched', 'Picked Up', 'Out for Delivery', 'Delivered', 'Completed'].includes(order.status)) {
    const { data: paymentAttempt, error: paymentAttemptError } = await database
      .from('daraja_order_payment_attempts')
      .select('mpesa_receipt')
      .eq('order_id', orderId)
      .eq('status', 'paid')
      .maybeSingle();
    if (paymentAttemptError) {
      console.error('[OrderStatus] Could not load the Safaricom payment receipt:', paymentAttemptError);
      return NextResponse.json({ error: 'Payment confirmation could not be loaded.' }, { status: 503 });
    }
    paymentReceipt = paymentAttempt?.mpesa_receipt || null;
  }

  let orderItems: Array<{
    product_id: number | null;
    quantity: number;
    unit_price: number;
    size: string | null;
    product_name_snapshot: string | null;
    is_mystery_gift: boolean;
  }> = [];
  if (includeItems || ['Paid', 'Delivered', 'Completed'].includes(order.status)) {
    const { data, error } = await database
      .from('order_items')
      .select('product_id, quantity, unit_price, size, product_name_snapshot, is_mystery_gift')
      .eq('order_id', orderId);
    if (error) {
      console.error('[OrderStatus] Could not load order items for receipt:', error);
      if (includeItems) {
        return NextResponse.json({ error: 'Order items could not be loaded.' }, { status: 503 });
      }
    } else {
      orderItems = data || [];
    }
  }

  const productIds = [...new Set((orderItems || [])
    .map((item) => item.product_id)
    .filter((productId): productId is number => typeof productId === 'number'))];
  let productNames = new Map<number, string>();
  let productImages = new Map<number, string | null>();
  if (productIds.length > 0) {
    const { data: products, error: productsError } = await database
      .from('products')
      .select('id, name, image_url')
      .in('id', productIds);
    if (productsError) {
      console.error('[OrderStatus] Could not load product names for receipt:', productsError);
      if (includeItems && orderItems.some(item => !item.product_name_snapshot && !item.is_mystery_gift)) {
        return NextResponse.json({ error: 'Order item names could not be loaded.' }, { status: 503 });
      }
    } else {
      productNames = new Map((products || []).map((product) => [product.id, product.name]));
      productImages = new Map((products || []).map((product) => [product.id, product.image_url]));
    }
  }

  return NextResponse.json({
    order: {
      id: order.id,
      customer_name: order.customer_name,
      customer_phone: order.customer_phone,
      total_price: order.total_price,
      status: order.status,
      payment_method: order.payment_method,
      checkout_request_id: order.checkout_request_id,
      payment_receipt: paymentReceipt,
      delivery_area: order.delivery_area,
      created_at: order.created_at,
      note: order.note,
      gift_message: order.gift_message,
      order_items: (orderItems || []).map((item) => ({
        product_id: item.product_id,
        product_name: item.product_name_snapshot
          || (item.product_id ? productNames.get(item.product_id) : undefined),
        image_url: item.product_id ? productImages.get(item.product_id) || null : null,
        quantity: item.quantity,
        unit_price: item.unit_price,
        size: item.size,
        is_mystery_gift: item.is_mystery_gift
      })),
      isAccountOrder: Boolean(authenticatedUserId && order.user_id === authenticatedUserId)
    }
  }, {
    headers: { 'Cache-Control': 'no-store' }
  });
}
