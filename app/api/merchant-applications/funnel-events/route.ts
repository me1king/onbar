import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { isSameOriginRequest } from '@/lib/adminAccess.server';

export const dynamic = 'force-dynamic';

const eventTypes = new Set([
  'eligibility_started',
  'requirements_viewed',
  'application_started',
  'stage_entered',
  'stage_exited',
  'draft_saved',
  'application_submitted'
]);
const stages = new Set([
  'eligibility', 'business', 'contact_area', 'operations', 'goods_docs',
  'alcohol_account', 'alcohol_identity', 'alcohol_location', 'alcohol_licences',
  'alcohol_payments', 'alcohol_products', 'alcohol_rules', 'alcohol_review'
]);
const recentEventCounts = new Map<string, { count: number; resetAt: number }>();

function getDatabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return url && key ? createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } }) : null;
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  }

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Provide a valid onboarding event.' }, { status: 400 });
  }

  const sessionId = typeof body.sessionId === 'string' ? body.sessionId : '';
  const eventType = typeof body.eventType === 'string' ? body.eventType : '';
  const stage = typeof body.stage === 'string' ? body.stage : '';
  const durationMs = body.durationMs;
  const campaignSource = body.campaignSource;
  const campaignName = body.campaignName;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId)
    || !eventTypes.has(eventType)
    || !stages.has(stage)
    || body.analyticsConsent !== true
    || (campaignSource !== undefined && (typeof campaignSource !== 'string' || !/^[A-Za-z0-9_.-]{1,60}$/.test(campaignSource)))
    || (campaignName !== undefined && (typeof campaignName !== 'string' || !/^[A-Za-z0-9_.-]{1,100}$/.test(campaignName)))
    || (eventType === 'stage_exited'
      && (typeof durationMs !== 'number' || !Number.isSafeInteger(durationMs) || durationMs < 0 || durationMs > 86_400_000))
    || (eventType !== 'stage_exited' && durationMs !== undefined)) {
    return NextResponse.json({ error: 'The event requires explicit analytics consent and valid coarse journey details.' }, { status: 400 });
  }

  const database = getDatabase();
  if (!database) {
    return NextResponse.json({ error: 'Onboarding analytics are not configured.' }, { status: 503 });
  }

  const now = Date.now();
  if (recentEventCounts.size > 1_000) {
    for (const [id, entry] of recentEventCounts) {
      if (entry.resetAt <= now) recentEventCounts.delete(id);
    }
  }
  const previous = recentEventCounts.get(sessionId);
  if (previous && previous.resetAt > now && previous.count >= 120) {
    return NextResponse.json({ error: 'Too many onboarding events were sent for this session.' }, { status: 429 });
  }
  recentEventCounts.set(sessionId, previous && previous.resetAt > now
    ? { count: previous.count + 1, resetAt: previous.resetAt }
    : { count: 1, resetAt: now + 60 * 60 * 1000 });

  const { error } = await database.from('merchant_onboarding_funnel_events').insert({
    session_id: sessionId,
    event_type: eventType,
    stage,
    ...(typeof durationMs === 'number' ? { duration_ms: durationMs } : {}),
    ...(typeof campaignSource === 'string' ? { campaign_source: campaignSource } : {}),
    ...(typeof campaignName === 'string' ? { campaign_name: campaignName } : {}),
    consented_at: new Date().toISOString()
  });
  if (error) {
    console.error('[MerchantOnboardingFunnel] Could not save consented event:', error);
    return NextResponse.json({
      error: /merchant_onboarding_funnel_events|schema cache/i.test(error.message)
        ? 'Onboarding analytics are not installed yet. Apply supabase/MERCHANT_ONBOARDING_GROWTH_MIGRATION.sql.'
        : 'The onboarding event could not be saved.'
    }, { status: 503 });
  }
  return NextResponse.json({ recorded: true }, { status: 202 });
}
