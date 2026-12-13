import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

function isUuid(value: unknown): value is string {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

async function getCustomer(request: Request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const publicKey = (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )?.trim();
  if (!url || !serviceKey || !publicKey) {
    return { error: NextResponse.json({ error: 'Substitution requests are temporarily unavailable.' }, { status: 503 }) };
  }
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return { error: NextResponse.json({ error: 'Sign in to review this substitution.' }, { status: 401 }) };
  const options = { auth: { autoRefreshToken: false, persistSession: false } };
  const auth = createClient(url, publicKey, options);
  const { data: { user }, error } = await auth.auth.getUser(token);
  if (error || !user) return { error: NextResponse.json({ error: 'Your sign-in has expired.' }, { status: 401 }) };
  return { database: createClient(url, serviceKey, options), user };
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const proposalId = url.searchParams.get('proposalId');
  if (!isUuid(proposalId)) return NextResponse.json({ error: 'Choose a valid substitution request.' }, { status: 400 });
  const access = await getCustomer(request);
  if (access.error) return access.error;
  const { data, error } = await access.database.from('merchant_substitution_proposals')
    .select('id, order_id, order_item_id, original_product_name, replacement_product_name, quantity, unit_price, status, created_at, expires_at, responded_at, applied_at')
    .eq('id', proposalId)
    .eq('customer_user_id', access.user.id)
    .maybeSingle();
  if (error) {
    console.error('[CustomerSubstitutions] Could not load customer proposal:', error);
    return NextResponse.json({ error: 'Substitution details could not be loaded.' }, { status: 503 });
  }
  if (!data) return NextResponse.json({ error: 'That substitution request is not available in your account.' }, { status: 404 });
  return NextResponse.json({ proposal: data }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json({ error: 'Substitution response must be a JSON object.' }, { status: 400 });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Substitution response must be valid JSON.' }, { status: 400 });
  }
  if (!isUuid(body.proposalId) || !['accepted', 'rejected'].includes(String(body.decision))) {
    return NextResponse.json({ error: 'Choose accept or decline for a valid substitution request.' }, { status: 400 });
  }
  const access = await getCustomer(request);
  if (access.error) return access.error;
  const { data, error } = await access.database.rpc('respond_to_merchant_substitution', {
    p_proposal_id: body.proposalId,
    p_customer_user_id: access.user.id,
    p_decision: body.decision
  });
  if (error) {
    console.error('[CustomerSubstitutions] Could not save customer decision:', error);
    return NextResponse.json({ error: /already been answered/i.test(error.message)
      ? 'This request has already been answered.'
      : 'Your decision could not be saved. Please try again.' }, { status: 409 });
  }
  if (data === 'expired' || data === 'order_ineligible') {
    return NextResponse.json({ error: data === 'expired'
      ? 'This substitution request has expired.'
      : 'This order is no longer eligible for a substitution.' }, { status: 409 });
  }
  return NextResponse.json({ status: data });
}
