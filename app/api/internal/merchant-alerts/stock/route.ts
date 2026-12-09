import { timingSafeEqual } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { sendMerchantLowStockAlert } from '@/lib/merchantOrderAlerts.server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type LowStockCandidate = {
  application_id: string;
  product_id: number | string;
  product_name: string;
  available_quantity: number | string;
};

function isLowStockCandidate(value: unknown): value is LowStockCandidate {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as Record<string, unknown>;
  return typeof row.application_id === 'string'
    && (typeof row.product_id === 'number' || typeof row.product_id === 'string')
    && Number.isSafeInteger(Number(row.product_id))
    && typeof row.product_name === 'string'
    && (typeof row.available_quantity === 'number' || typeof row.available_quantity === 'string')
    && Number.isSafeInteger(Number(row.available_quantity))
    && Number(row.available_quantity) >= 0;
}

function isAuthorized(request: Request) {
  const secret = process.env.INTERNAL_API_SECRET?.trim();
  const supplied = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim();
  if (!secret || !supplied) return false;
  const expectedBuffer = Buffer.from(secret);
  const suppliedBuffer = Buffer.from(supplied);
  return expectedBuffer.length === suppliedBuffer.length && timingSafeEqual(expectedBuffer, suppliedBuffer);
}

export async function POST(request: Request) {
  if (!isAuthorized(request)) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) return NextResponse.json({ error: 'Stock alert processing is not configured.' }, { status: 503 });

  const database = createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  try {
    const { data, error } = await database.rpc('list_merchant_low_stock_candidates');
    if (error) throw error;
    const rows: unknown = data;
    if (!Array.isArray(rows) || !rows.every(isLowStockCandidate)) {
      throw new Error('Low-stock candidate RPC returned an invalid response shape.');
    }

    const results = await Promise.all(rows.map(candidate =>
      sendMerchantLowStockAlert(database, {
        applicationId: candidate.application_id,
        productId: Number(candidate.product_id),
        productName: candidate.product_name,
        available: Math.max(0, Number(candidate.available_quantity) || 0)
      })
    ));
    const sent = results.filter(result => result.sent).length;
    return NextResponse.json({ checked: rows.length, sent });
  } catch (error) {
    console.error('[MerchantStockAlerts] Scheduled low-stock scan failed:', error);
    return NextResponse.json({
      error: 'Low-stock reminders could not be processed. Confirm the smart stock alert migration and push setup.'
    }, { status: 503 });
  }
}
