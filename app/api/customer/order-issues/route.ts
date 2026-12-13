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
    return { error: NextResponse.json({ error: 'Order issue tracking is temporarily unavailable.' }, { status: 503 }) };
  }
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return { error: NextResponse.json({ error: 'Sign in to view your order issues.' }, { status: 401 }) };
  const options = { auth: { autoRefreshToken: false, persistSession: false } };
  const auth = createClient(url, publicKey, options);
  const { data: { user }, error } = await auth.auth.getUser(token);
  if (error || !user) return { error: NextResponse.json({ error: 'Your sign-in has expired.' }, { status: 401 }) };
  return { database: createClient(url, serviceKey, options), user };
}

export async function GET(request: Request) {
  const access = await getCustomer(request);
  if (access.error) return access.error;
  const { data: complaints, error: complaintError } = await access.database
    .from('customer_order_complaints')
    .select('id, order_id, order_item_id, category, description, created_at')
    .eq('customer_user_id', access.user.id)
    .order('created_at', { ascending: false })
    .limit(100);
  if (complaintError) {
    console.error('[CustomerOrderIssues] Could not load customer complaints:', complaintError);
    return NextResponse.json({ error: 'Your order issues could not be loaded.' }, { status: 503 });
  }
  const complaintIds = (complaints || []).map(complaint => complaint.id);
  if (!complaintIds.length) return NextResponse.json({ issues: [] }, { headers: { 'Cache-Control': 'no-store' } });

  const [{ data: cases, error: caseError }, { data: events, error: eventError }] = await Promise.all([
    access.database.from('customer_order_issue_cases')
      .select('complaint_id, status, assigned_to, resolution_note, updated_at, resolved_at')
      .in('complaint_id', complaintIds),
    access.database.from('customer_order_issue_events')
      .select('id, complaint_id, event_type, from_status, to_status, message, created_at')
      .in('complaint_id', complaintIds)
      .order('created_at', { ascending: true })
  ]);
  if (caseError || eventError) {
    console.error('[CustomerOrderIssues] Could not load issue progress:', caseError || eventError);
    return NextResponse.json({ error: 'Issue progress could not be loaded.' }, { status: 503 });
  }
  const caseById = new Map((cases || []).map(issueCase => [issueCase.complaint_id, issueCase]));
  const eventsById = new Map<string, typeof events>();
  for (const event of events || []) {
    const list = eventsById.get(event.complaint_id) || [];
    list.push(event);
    eventsById.set(event.complaint_id, list);
  }
  const issues = (complaints || []).map(complaint => ({
    ...complaint,
    progress: caseById.get(complaint.id) || null,
    events: eventsById.get(complaint.id) || []
  }));
  return NextResponse.json({ issues }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json({ error: 'Issue response must be a JSON object.' }, { status: 400 });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Issue response must be valid JSON.' }, { status: 400 });
  }
  if (!isUuid(body.complaintId) || !['confirm_resolved', 'need_more_help'].includes(String(body.action))) {
    return NextResponse.json({ error: 'Choose a valid issue and response.' }, { status: 400 });
  }
  const message = typeof body.message === 'string' ? body.message.trim() : null;
  if (body.action === 'need_more_help' && (!message || message.length < 10 || message.length > 2000)) {
    return NextResponse.json({ error: 'Describe what still needs attention in 10 to 2,000 characters.' }, { status: 400 });
  }
  const access = await getCustomer(request);
  if (access.error) return access.error;
  const { data, error } = await access.database.rpc('customer_respond_to_order_issue', {
    p_complaint_id: body.complaintId,
    p_customer_user_id: access.user.id,
    p_action: body.action,
    p_message: message
  });
  if (error) {
    console.error('[CustomerOrderIssues] Could not record customer response:', error);
    return NextResponse.json({ error: /not awaiting a customer response/i.test(error.message)
      ? 'This issue is not currently waiting for a customer response.'
      : 'Your issue response could not be saved.' }, { status: 409 });
  }
  return NextResponse.json({ status: data });
}
