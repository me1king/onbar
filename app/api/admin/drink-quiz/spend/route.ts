import { NextResponse } from 'next/server';
import { getAdminSession, hasAdminPermission, isSameOriginRequest } from '@/lib/adminAccess.server';
import { createServerSupabaseClient } from '@/lib/serverSupabase';

export const dynamic = 'force-dynamic';

function isValidDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export async function GET() {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Admin access required.' }, { status: 401 });
  if (!hasAdminPermission(session, 'can_manage_marketing')) {
    return NextResponse.json({ error: 'Marketing management access required.' }, { status: 403 });
  }
  const database = createServerSupabaseClient();
  if (!database) return NextResponse.json({ error: 'Server-side marketing database access is not configured.' }, { status: 503 });

  const { data, error } = await database
    .from('drink_quiz_ad_spend')
    .select('id,source,campaign,spend_ksh,period_start,period_end')
    .order('period_start', { ascending: false })
    .limit(500);
  if (error) {
    console.error('[DrinkQuizSpend] Could not load campaign spend:', error);
    const missingMigration = error.code === '42P01' || error.code === 'PGRST205';
    return NextResponse.json({
      error: missingMigration
        ? 'Apply supabase/DRINK_QUIZ_MERCHANDISING_MIGRATION.sql before recording ad spend.'
        : 'Campaign spend could not be loaded.'
    }, { status: 503 });
  }
  return NextResponse.json({ spend: data || [] }, {
    headers: { 'Cache-Control': 'private, no-store, max-age=0' }
  });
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
  const database = createServerSupabaseClient();
  if (!database) return NextResponse.json({ error: 'Server-side marketing database access is not configured.' }, { status: 503 });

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
  const source = typeof body.source === 'string' ? body.source.trim() : '';
  const campaign = typeof body.campaign === 'string' ? body.campaign.trim() : '';
  const spendKsh = Number(body.spend_ksh);
  const periodStart = body.period_start;
  const periodEnd = body.period_end;
  if (!source || source.length > 100 || !campaign || campaign.length > 120
    || !Number.isFinite(spendKsh) || spendKsh < 0 || spendKsh > 100_000_000
    || !isValidDate(periodStart) || !isValidDate(periodEnd) || periodEnd < periodStart) {
    return NextResponse.json({ error: 'Enter a source, campaign, valid non-negative KSh spend, and a valid date range.' }, { status: 400 });
  }

  const { data, error } = await database
    .from('drink_quiz_ad_spend')
    .upsert({
      source,
      campaign,
      spend_ksh: spendKsh,
      period_start: periodStart,
      period_end: periodEnd,
      updated_at: new Date().toISOString()
    }, { onConflict: 'source,campaign,period_start,period_end' })
    .select('id,source,campaign,spend_ksh,period_start,period_end')
    .single();
  if (error) {
    console.error('[DrinkQuizSpend] Could not save campaign spend:', error);
    const missingMigration = error.code === '42P01' || error.code === 'PGRST205';
    return NextResponse.json({
      error: missingMigration
        ? 'Apply supabase/DRINK_QUIZ_MERCHANDISING_MIGRATION.sql before recording ad spend.'
        : 'Campaign spend could not be saved.'
    }, { status: 503 });
  }
  return NextResponse.json({ spend: data });
}

export async function DELETE(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'This request must come from the admin site.' }, { status: 403 });
  }
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Admin access required.' }, { status: 401 });
  if (!hasAdminPermission(session, 'can_manage_marketing')) {
    return NextResponse.json({ error: 'Marketing management access required.' }, { status: 403 });
  }
  const id = new URL(request.url).searchParams.get('id');
  if (!id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    return NextResponse.json({ error: 'A valid spend entry ID is required.' }, { status: 400 });
  }
  const database = createServerSupabaseClient();
  if (!database) return NextResponse.json({ error: 'Server-side marketing database access is not configured.' }, { status: 503 });
  const { data, error } = await database
    .from('drink_quiz_ad_spend')
    .delete()
    .eq('id', id)
    .select('id')
    .maybeSingle();
  if (error) {
    console.error('[DrinkQuizSpend] Could not delete campaign spend:', error);
    return NextResponse.json({ error: 'Campaign spend could not be removed.' }, { status: 503 });
  }
  if (!data) return NextResponse.json({ error: 'Campaign spend entry not found.' }, { status: 404 });
  return NextResponse.json({ ok: true });
}
