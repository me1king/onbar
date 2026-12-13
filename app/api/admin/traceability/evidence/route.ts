import { NextResponse } from 'next/server';
import { getAdminSession, hasAdminPermission } from '@/lib/adminAccess.server';
import { createServerSupabaseClient } from '@/lib/serverSupabase';
import { summarizeComplaintPatterns } from '@/lib/adminOrderEvidence.mjs';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 500;
const MAX_HISTORY_ROWS = 5000;
const WINDOW_DAYS = 90;

type Page<T> = {
  rows: T[];
  complete: boolean;
  error: { message: string } | null;
};

async function collectPages<T>(
  load: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>
): Promise<Page<T>> {
  const rows: T[] = [];
  for (let offset = 0; offset < MAX_HISTORY_ROWS; offset += PAGE_SIZE) {
    const result = await load(offset, offset + PAGE_SIZE - 1);
    if (result.error) return { rows: [], complete: false, error: result.error };
    const page = result.data || [];
    rows.push(...page);
    if (page.length < PAGE_SIZE) return { rows, complete: true, error: null };
  }
  return { rows, complete: false, error: null };
}

function source<T>(data: T[] | null | undefined, error: unknown, unavailableMessage: string) {
  return error
    ? { availability: 'unavailable' as const, reason: unavailableMessage, records: [] as T[] }
    : { availability: 'available' as const, records: data || [] };
}

export async function GET(request: Request) {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Admin access required.' }, { status: 401 });
  if (!hasAdminPermission(session, 'can_manage_orders')) {
    return NextResponse.json({ error: 'Order traceability permission is required.' }, { status: 403 });
  }
  if (!hasAdminPermission(session, 'can_view_sensitive_data')) {
    return NextResponse.json({ error: 'Sensitive evidence access is required.' }, { status: 403 });
  }

  const orderId = Number(new URL(request.url).searchParams.get('orderId'));
  if (!Number.isSafeInteger(orderId) || orderId < 1) {
    return NextResponse.json({ error: 'Enter a valid order ID.' }, { status: 400 });
  }

  const database = createServerSupabaseClient();
  if (!database) {
    return NextResponse.json({ error: 'Evidence database access is not configured.' }, { status: 503 });
  }

  const { data: order, error: orderError } = await database
    .from('orders')
    .select('id,user_id,rider_phone,status,created_at')
    .eq('id', orderId)
    .maybeSingle();
  if (orderError) {
    console.error('[TraceabilityEvidence] Could not load order:', orderError);
    return NextResponse.json({ error: 'Order evidence could not be loaded.' }, { status: 503 });
  }
  if (!order) return NextResponse.json({ error: 'Order not found.' }, { status: 404 });

  const actor = session.email || session.role;
  const { error: auditError } = await database.from('merchant_trace_access_events').insert({
    actor,
    query_type: 'order',
    query_value: `evidence:${orderId}`
  });
  if (auditError) {
    console.error('[TraceabilityEvidence] Could not audit evidence access:', auditError);
    return NextResponse.json({ error: 'Evidence access could not be audited.' }, { status: 503 });
  }

  const complaintResult = await database.from('customer_order_complaints')
    .select('id,order_id,order_item_id,category,description,created_at,customer_user_id')
    .eq('order_id', orderId)
    .order('created_at', { ascending: false });
  const complaints = (complaintResult.data || []) as Array<{
    id: string;
    order_id: number;
    order_item_id: number | null;
    category: string;
    description: string;
    created_at: string;
    customer_user_id: string;
  }>;
  const complaintIds = complaints.map(complaint => complaint.id);

  const [caseResult, issueEventResult, fulfillmentResult, incidentResult, idCheckResult, chatResult] = await Promise.all([
    complaintIds.length
      ? database.from('customer_order_issue_cases')
        .select('complaint_id,status,assigned_to,resolution_note,updated_at,resolved_at')
        .in('complaint_id', complaintIds)
      : Promise.resolve({ data: null, error: null }),
    complaintIds.length
      ? database.from('customer_order_issue_events')
        .select('id,complaint_id,actor,event_type,from_status,to_status,message,created_at')
        .in('complaint_id', complaintIds).order('created_at', { ascending: true })
      : Promise.resolve({ data: null, error: null }),
    database.from('merchant_fulfillment_events')
      .select('id,event_type,actor,details,occurred_at')
      .eq('order_id', orderId).order('occurred_at', { ascending: true }),
    database.from('merchant_incidents')
      .select('id,incident_code,category,description,status,severity,resolution_note,created_at')
      .eq('order_id', orderId).order('created_at', { ascending: false }),
    database.from('orders').select('customer_id_checked_at').eq('id', orderId).maybeSingle(),
    database.from('order_chat_messages')
      .select('application_id,author_role,body,created_at')
      .eq('order_id', orderId)
      .order('created_at', { ascending: true })
  ]);

  const incidentIds = (incidentResult.data || []).map((incident: { id: string }) => incident.id);
  const incidentEventResult = incidentIds.length
    ? await database.from('merchant_incident_events')
      .select('id,incident_id,event_type,actor,details,created_at')
      .in('incident_id', incidentIds).order('created_at', { ascending: true })
    : { data: null, error: null };

  const since = new Date(Date.now() - WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const customerHistory = order.user_id
    ? await collectPages((from, to) => database.from('customer_order_complaints')
      .select('order_id')
      .eq('customer_user_id', order.user_id)
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .range(from, to))
    : { rows: [], complete: false, error: null };

  const recentComplaintHistory = await collectPages((from, to) => database.from('customer_order_complaints')
    .select('order_id')
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .range(from, to));
  let riderLinkedReports: Array<{ order_id: number }> | null = null;
  let riderHistoryComplete = recentComplaintHistory.complete;
  if (order.rider_phone && !recentComplaintHistory.error) {
    const historyOrderIds = [...new Set(recentComplaintHistory.rows.map(row => Number(row.order_id)).filter(Number.isSafeInteger))];
    const riderOrders = new Map<number, string | null>();
    let riderOrderError = false;
    for (let offset = 0; offset < historyOrderIds.length; offset += PAGE_SIZE) {
      const ids = historyOrderIds.slice(offset, offset + PAGE_SIZE);
      const result = await database.from('orders').select('id,rider_phone').in('id', ids);
      if (result.error) {
        riderOrderError = true;
        break;
      }
      for (const relatedOrder of result.data || []) {
        riderOrders.set(Number(relatedOrder.id), relatedOrder.rider_phone);
      }
    }
    if (!riderOrderError) {
      riderLinkedReports = recentComplaintHistory.rows.filter(row =>
        riderOrders.get(Number(row.order_id)) === order.rider_phone
      );
    } else {
      riderLinkedReports = null;
      riderHistoryComplete = false;
    }
  } else {
    riderLinkedReports = null;
    riderHistoryComplete = false;
  }

  const customerReports = order.user_id && !customerHistory.error
    ? customerHistory.rows
    : order.user_id ? null : [];
  const patternSignals = summarizeComplaintPatterns({
    customerReports: customerReports as Array<{ order_id: number }> | null,
    riderLinkedReports,
    customerComplete: customerHistory.complete,
    riderComplete: riderHistoryComplete
  });

  const idCheck = idCheckResult.error
    ? {
      status: 'unavailable',
      checkedAt: null,
      note: 'The ID-check timestamp could not be read. This does not establish whether an ID check occurred.'
    }
    : idCheckResult.data?.customer_id_checked_at
      ? {
        status: 'timestamp_recorded',
        checkedAt: idCheckResult.data.customer_id_checked_at,
        note: 'A timestamp is recorded; this pack does not independently verify the check.'
      }
      : {
        status: 'no_timestamp_recorded',
        checkedAt: null,
        note: 'No ID-check timestamp is recorded. This does not establish whether an ID check occurred.'
      };

  const evidence = {
    complaints: source(complaints, complaintResult.error, 'Complaint records are unavailable.'),
    issueCases: source(caseResult.data, caseResult.error, 'Issue status records are unavailable.'),
    issueTimeline: source(
      (issueEventResult.data || []).map(event => ({
        ...event,
        actor: event.actor.startsWith('customer:') ? 'customer' : event.actor
      })),
      issueEventResult.error,
      'Issue timeline records are unavailable.'
    ),
    fulfillmentEvents: source(fulfillmentResult.data, fulfillmentResult.error, 'Fulfillment event records are unavailable.'),
    incidents: source(incidentResult.data, incidentResult.error, 'Incident records are unavailable.'),
    incidentTimeline: source(incidentEventResult.data, incidentEventResult.error, 'Incident timeline records are unavailable.'),
    idCheck,
    photos: {
      status: 'unavailable',
      note: 'No photo record is included in this order evidence pack.'
    },
    chat: source(chatResult.data, chatResult.error, 'Order chat records are unavailable.'),
    findings: {
      status: 'not_assessed',
      note: 'Complaint records and counts are descriptive only; this pack makes no finding of customer or rider fault or fraud and triggers no penalty.'
    }
  };

  return NextResponse.json({
    generatedAt: new Date().toISOString(),
    windowStart: since,
    order: { id: order.id, status: order.status, createdAt: order.created_at },
    patternSignals,
    evidence
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}
