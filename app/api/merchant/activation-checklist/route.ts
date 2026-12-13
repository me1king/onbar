import { NextResponse } from 'next/server';
import { getMarketMerchantContext } from '@/lib/marketMerchantAuth.server';
import { buildMerchantActivationChecklist } from '@/lib/merchantActivationChecklist.mjs';

export const dynamic = 'force-dynamic';

function isMissingSchema(error: { code?: string; message?: string }) {
  return ['42P01', '42703', 'PGRST200', 'PGRST204', 'PGRST205'].includes(error.code || '')
    || /schema cache|does not exist|could not find the table|could not find the column/i.test(error.message || '');
}

export async function GET(request: Request) {
  const context = await getMarketMerchantContext(request);
  if ('response' in context) return context.response;

  const [productsResult, orderResult] = await Promise.all([
    context.database
      .from('mm_products')
      .select('id,name,status,review_note,created_at')
      .eq('merchant_id', context.merchantId)
      .order('created_at', { ascending: false })
      .limit(100),
    context.database
      .from('mm_order_requests')
      .select('id,reference,status,payment_status,created_at')
      .eq('merchant_id', context.merchantId)
      .neq('status', 'cancelled')
      .order('created_at', { ascending: true })
      .limit(1)
  ]);

  const productError = productsResult.error
    ? isMissingSchema(productsResult.error)
      ? 'Product records are unavailable because the required product schema is missing. Install the Midnight Market Foundation and Merchant Studio migrations, then refresh.'
      : 'Could not load product records. Check the merchant database connection and try again.'
    : null;
  const orderError = orderResult.error
    ? isMissingSchema(orderResult.error)
      ? 'Order records are unavailable because the mm_order_requests schema is missing. Install the Market orders migration and its admin-control upgrade, then refresh.'
      : 'Could not load order records. Check the merchant database connection and try again.'
    : null;

  if (productsResult.error) console.error('[MerchantActivation] Could not load merchant products:', productsResult.error);
  if (orderResult.error) console.error('[MerchantActivation] Could not load merchant orders:', orderResult.error);

  const steps = buildMerchantActivationChecklist({
    products: productsResult.error ? null : (productsResult.data || []),
    productError,
    order: orderResult.error ? null : (orderResult.data?.[0] || null),
    orderError,
    shopUrl: context.merchantSlug ? `/market/store/${encodeURIComponent(context.merchantSlug)}` : null
  });
  return NextResponse.json({ steps }, {
    headers: { 'Cache-Control': 'private, no-store, max-age=0' }
  });
}
