import { NextResponse } from 'next/server';
import { getAdminSession, hasAdminPermission, isSameOriginRequest } from '@/lib/adminAccess.server';
import {
  normalizeCampaignLabel,
  summarizeCampaignPerformance,
  type CampaignOrder,
  type CampaignSession,
  type CampaignSpendEntry
} from '@/lib/campaignAttribution.mjs';
import { createServerSupabaseClient } from '@/lib/serverSupabase';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 1000;
const MAX_ROWS = 20_000;

function isValidDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function migrationError(error: unknown) {
  if (!error || typeof error !== 'object' || !('code' in error) || typeof error.code !== 'string') return false;
  return ['42P01', '42703', 'PGRST204', 'PGRST205'].includes(error.code);
}

async function loadSessions(database: NonNullable<ReturnType<typeof createServerSupabaseClient>>, since: string) {
  const rows: CampaignSession[] = [];
  for (let offset = 0; offset < MAX_ROWS; offset += PAGE_SIZE) {
    const { data, error } = await database.from('customer_sessions')
      .select('id,source_channel,attribution_medium,campaign_id,last_touch_source,last_touch_medium,last_touch_campaign,analytics_consent')
      .eq('analytics_consent', true)
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) throw error;
    rows.push(...(data || []) as CampaignSession[]);
    if (!data || data.length < PAGE_SIZE) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

async function loadOrders(
  database: NonNullable<ReturnType<typeof createServerSupabaseClient>>,
  since: string,
  until: string
) {
  const rows: CampaignOrder[] = [];
  for (let offset = 0; offset < MAX_ROWS; offset += PAGE_SIZE) {
    const { data, error } = await database.from('orders')
      .select('id,session_id,analytics_session_id,total_price,status,created_at,last_touch_source,last_touch_medium,last_touch_campaign')
      .in('status', ['paid', 'delivered', 'completed', 'Paid', 'Delivered', 'Completed'])
      .gte('created_at', since)
      .lte('created_at', until)
      .order('created_at', { ascending: false })
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) throw error;
    rows.push(...(data || []) as CampaignOrder[]);
    if (!data || data.length < PAGE_SIZE) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

export async function GET() {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Admin access required.' }, { status: 401 });
  if (!hasAdminPermission(session, 'can_view_revenue')) {
    return NextResponse.json({ error: 'Campaign performance requires revenue permission.' }, { status: 403 });
  }

  const database = createServerSupabaseClient();
  if (!database) {
    return NextResponse.json({ error: 'Server-side campaign reporting access is not configured.' }, { status: 503 });
  }

  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const sinceDate = new Date(todayUtc - 89 * 24 * 60 * 60 * 1000);
  const since = sinceDate.toISOString();
  const startDate = since.slice(0, 10);
  const endDate = now.toISOString().slice(0, 10);

  try {
    const [sessions, orders, spendResult] = await Promise.all([
      loadSessions(database, since),
      loadOrders(database, since, now.toISOString()),
      database.from('customer_campaign_spend')
        .select('id,source,medium,campaign,spend_ksh,period_start,period_end')
        .lte('period_start', endDate)
        .gte('period_end', startDate)
        .order('period_start', { ascending: false })
        .limit(500)
    ]);
    if (spendResult.error) throw spendResult.error;
    const spend = (spendResult.data || []) as CampaignSpendEntry[];

    return NextResponse.json({
      windowDays: 90,
      windowStart: startDate,
      windowEnd: endDate,
      minimumAudience: 5,
      canManageSpend: hasAdminPermission(session, 'can_manage_marketing'),
      truncated: sessions.truncated || orders.truncated,
      ...summarizeCampaignPerformance(sessions.rows, orders.rows, spend, startDate, endDate)
    }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
  } catch (error) {
    console.error('[CustomerCampaigns] Could not load campaign performance:', error);
    return NextResponse.json({
      error: migrationError(error)
        ? 'Apply supabase/CUSTOMER_CAMPAIGN_ATTRIBUTION_MIGRATION.sql to enable first- and last-touch campaign reporting.'
        : 'Campaign performance could not be loaded.'
    }, { status: 503 });
  }
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'This request must come from the admin site.' }, { status: 403 });
  }
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Admin access required.' }, { status: 401 });
  if (!hasAdminPermission(session, 'can_manage_marketing')) {
    return NextResponse.json({ error: 'Marketing management access required.' }, { status: 403 });
  }

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json({ error: 'A valid campaign spend entry is required.' }, { status: 400 });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'A valid campaign spend entry is required.' }, { status: 400 });
  }

  const source = normalizeCampaignLabel(body.source, 80);
  const medium = normalizeCampaignLabel(body.medium, 60);
  const campaign = normalizeCampaignLabel(body.campaign, 120);
  const spendKsh = typeof body.spend_ksh === 'number'
    ? body.spend_ksh
    : typeof body.spend_ksh === 'string' && body.spend_ksh.trim()
      ? Number(body.spend_ksh)
      : Number.NaN;
  if (!source || ['direct', 'unattributed'].includes(source)
    || !medium || !campaign || ['direct', 'unattributed'].includes(campaign)
    || !Number.isFinite(spendKsh) || spendKsh < 0 || spendKsh > 100_000_000
    || !isValidDate(body.period_start) || !isValidDate(body.period_end) || body.period_end < body.period_start) {
    return NextResponse.json({
      error: 'Enter valid, non-personal source, medium, and campaign labels, KSh spend, and an inclusive date range.'
    }, { status: 400 });
  }

  const database = createServerSupabaseClient();
  if (!database) return NextResponse.json({ error: 'Server-side campaign reporting access is not configured.' }, { status: 503 });
  const { data, error } = await database.from('customer_campaign_spend')
    .upsert({
      source,
      medium,
      campaign,
      spend_ksh: spendKsh,
      period_start: body.period_start,
      period_end: body.period_end,
      updated_at: new Date().toISOString()
    }, { onConflict: 'source,medium,campaign,period_start,period_end' })
    .select('id,source,medium,campaign,spend_ksh,period_start,period_end')
    .single();
  if (error) {
    console.error('[CustomerCampaigns] Could not save campaign spend:', error);
    return NextResponse.json({
      error: migrationError(error)
        ? 'Apply supabase/CUSTOMER_CAMPAIGN_ATTRIBUTION_MIGRATION.sql before recording campaign spend.'
        : 'Campaign spend could not be saved.'
    }, { status: 503 });
  }
  return NextResponse.json({ spend: data });
}
