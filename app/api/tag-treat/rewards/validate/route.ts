import { NextResponse } from 'next/server';
import { isSameOriginRequest } from '@/lib/adminAccess.server';
import {
  createTagTreatClients,
  createTagTreatCustomerKey,
  isTagTreatRewardCode,
  validateTagTreatReward
} from '@/lib/tagTreat.server';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  }
  const clients = createTagTreatClients();
  if (!clients) return NextResponse.json({ error: 'Tag & Treat is not configured on the server.' }, { status: 503 });

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Enter your Tag & Treat code, phone number, and item subtotal.' }, { status: 400 });
  }
  const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
  const phone = typeof body.phone === 'string' ? body.phone : '';
  const subtotal = Number(body.subtotal);
  if (!isTagTreatRewardCode(code) || !Number.isSafeInteger(subtotal) || subtotal < 0) {
    return NextResponse.json({ error: 'Enter your Tag & Treat code and a valid item subtotal.' }, { status: 400 });
  }
  const customerKey = createTagTreatCustomerKey(phone);
  if (!customerKey) return NextResponse.json({ error: 'Enter the Kenyan phone number used for your order.' }, { status: 400 });

  const result = await validateTagTreatReward(clients.database, code, customerKey, subtotal);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({
    ok: true,
    coupon: {
      code,
      discount_percent: Number(result.campaign.reward_percent),
      max_discount: Number(result.campaign.reward_cap_ksh),
      minimum_order: Number(result.campaign.minimum_order_ksh),
      expires_at: result.expiresAt,
      prize_label: 'Tag & Treat reward'
    }
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}
