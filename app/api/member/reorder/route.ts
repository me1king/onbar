import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { getUnavailableReorderItems } from '@/lib/reorderAvailability.mjs';

export const dynamic = 'force-dynamic';

type OrderLine = {
  product_id: number | null;
  quantity: number | null;
  size: string | null;
  addons: unknown;
  product_name_snapshot: string | null;
};

type CatalogProduct = {
  id: number;
  name: string;
  price: number;
  old_price: number | null;
  stock: number | null;
  variant_stock: Record<string, number> | null;
  variant_prices: Record<string, number> | null;
  image_url: string | null;
  category: string | null;
  status: string | null;
  hide_product: boolean | null;
  is_available_now: boolean | null;
  is_bite: boolean | null;
  is_snack: boolean | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function parseAddons(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.flatMap(addon => {
    if (!isRecord(addon)) return [];
    const id = typeof addon.id === 'string' ? addon.id : '';
    return id ? [id] : [];
  });
}

export async function POST(request: Request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const publicKey = (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )?.trim();
  if (!url || !serviceKey || !publicKey) {
    return NextResponse.json({ error: 'Reordering is temporarily unavailable.' }, { status: 503 });
  }
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return NextResponse.json({ error: 'Sign in to reorder a previous purchase.' }, { status: 401 });

  let orderId: number;
  try {
    const body: unknown = await request.json();
    orderId = isRecord(body) ? Number(body.orderId) : Number.NaN;
  } catch {
    return NextResponse.json({ error: 'Choose a valid previous order.' }, { status: 400 });
  }
  if (!Number.isSafeInteger(orderId) || orderId < 1) {
    return NextResponse.json({ error: 'Choose a valid previous order.' }, { status: 400 });
  }

  const options = { auth: { autoRefreshToken: false, persistSession: false } };
  const auth = createClient(url, publicKey, options);
  const { data: { user }, error: authError } = await auth.auth.getUser(token);
  if (authError || !user) return NextResponse.json({ error: 'Your sign-in has expired.' }, { status: 401 });
  const database = createClient(url, serviceKey, options);

  const { data: order, error: orderError } = await database.from('orders')
    .select('id, user_id, status')
    .eq('id', orderId)
    .eq('user_id', user.id)
    .maybeSingle();
  if (orderError) {
    console.error('[MemberReorder] Could not verify order ownership:', orderError);
    return NextResponse.json({ error: 'Order ownership could not be verified.' }, { status: 503 });
  }
  if (!order) return NextResponse.json({ error: 'That order is not available in your account.' }, { status: 404 });
  if (!['Delivered', 'Completed'].includes(order.status)) {
    return NextResponse.json({ error: 'Only delivered orders can be reordered.' }, { status: 409 });
  }

  const { data: lines, error: linesError } = await database.from('order_items')
    .select('product_id,quantity,size,addons,product_name_snapshot')
    .eq('order_id', orderId);
  if (linesError) {
    console.error('[MemberReorder] Could not load previous order items:', linesError);
    return NextResponse.json({ error: 'Previous order items could not be loaded.' }, { status: 503 });
  }
  const orderLines = (lines || []) as OrderLine[];
  if (!orderLines.length) return NextResponse.json({ error: 'This order does not contain reorderable items.' }, { status: 409 });

  const productIds = [...new Set(orderLines
    .map(line => Number(line.product_id))
    .filter(id => Number.isSafeInteger(id) && id > 0))];
  if (!productIds.length || orderLines.some(line => !line.product_id)) {
    return NextResponse.json({ error: 'One or more items from this order are no longer in the catalog.' }, { status: 409 });
  }

  const { data: products, error: productsError } = await database.from('products')
    .select('id,name,price,old_price,stock,variant_stock,variant_prices,image_url,category,status,hide_product,is_available_now,is_bite,is_snack')
    .in('id', productIds);
  if (productsError) {
    console.error('[MemberReorder] Could not verify current products:', productsError);
    return NextResponse.json({ error: 'Current product availability could not be checked.' }, { status: 503 });
  }
  const productsById = new Map(((products || []) as CatalogProduct[]).map(product => [Number(product.id), product]));
  const unavailableItems = getUnavailableReorderItems(orderLines, [...productsById.values()]);
  if (unavailableItems.length) {
    return NextResponse.json({
      error: 'Some items are unavailable or no longer have enough stock. Nothing was added to your cart.',
      unavailableItems
    }, { status: 409 });
  }

  const addonIds = [...new Set(orderLines.flatMap(line => parseAddons(line.addons)))];
  const { data: addons, error: addonsError } = addonIds.length
    ? await database.from('food_addons').select('id,name,price').eq('is_active', true).in('id', addonIds)
    : { data: [], error: null };
  if (addonsError) {
    console.error('[MemberReorder] Could not verify current food extras:', addonsError);
    return NextResponse.json({ error: 'Current item extras could not be verified.' }, { status: 503 });
  }
  const addonsById = new Map((addons || []).map(addon => [String(addon.id), {
    id: String(addon.id),
    name: addon.name,
    price: Number(addon.price)
  }]));
  if (addonIds.some(id => !addonsById.has(id))) {
    return NextResponse.json({
      error: 'An extra from this order is no longer available. Nothing was added to your cart.',
      unavailableItems: ['One or more selected extras']
    }, { status: 409 });
  }

  const cartItems = orderLines.map(line => {
    const product = productsById.get(Number(line.product_id))!;
    const size = line.size?.trim() || 'Standard';
    const addonsForLine = parseAddons(line.addons).map(id => addonsById.get(id)!);
    const basePrice = Number(product.variant_prices?.[size] ?? product.price);
    return {
      id: Number(product.id),
      name: product.name,
      price: basePrice + addonsForLine.reduce((sum, addon) => sum + addon.price, 0),
      base_price: basePrice,
      image: product.image_url || '',
      quantity: Number(line.quantity),
      category: product.category || undefined,
      size,
      addons: addonsForLine,
      stock: Number(product.stock || 0),
      variant_stock: product.variant_stock || {},
      is_bite: Boolean(product.is_bite),
      is_snack: Boolean(product.is_snack),
      is_available_now: product.is_available_now !== false
    };
  });

  return NextResponse.json({ items: cartItems }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}
