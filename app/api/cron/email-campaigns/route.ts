import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/serverSupabase';
import { getPublicBaseUrl } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function isAuthorized(request: Request) {
  const secret = process.env.EMAIL_CAMPAIGN_SCHEDULER_SECRET?.trim();
  const authorization = request.headers.get('authorization') || '';
  if (!secret || secret.length < 32 || !authorization.startsWith('Bearer ')) return false;
  const supplied = Buffer.from(authorization.slice(7));
  const expected = Buffer.from(secret);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export async function POST(request: Request) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'Email campaign scheduler authentication failed.' }, { status: 401 });
  }
  const database = createServerSupabaseClient();
  if (!database) {
    return NextResponse.json({ error: 'Email campaign scheduler database access is not configured.' }, { status: 503 });
  }

  const { data: claimedCampaigns, error: claimError } = await database.rpc('mailhouse_claim_due_campaigns', {
    p_limit: 1
  });
  if (claimError) {
    console.error('[MailhouseScheduler] Could not claim due campaigns:', claimError);
    return NextResponse.json({
      error: /mailhouse_claim_due_campaigns/i.test(claimError.message)
        ? 'Run supabase/MAILHOUSE_CAMPAIGN_SCHEDULER_MIGRATION.sql before enabling scheduled sends.'
        : 'Due email campaigns could not be loaded.'
    }, { status: 503 });
  }

  const campaigns = claimedCampaigns || [];
  if (!campaigns.length) {
    return NextResponse.json({ ok: true, checked: 0, campaigns: [] });
  }

  const endpoint = new URL('/api/admin/email-studio', getPublicBaseUrl());
  if (endpoint.protocol !== 'https:') {
    return NextResponse.json({ error: 'Scheduled email sending requires a configured HTTPS production URL.' }, { status: 503 });
  }
  const secret = process.env.EMAIL_CAMPAIGN_SCHEDULER_SECRET?.trim() || '';
  const results: Array<{ campaignId: string; status: string; sent?: number; failed?: number; error?: string }> = [];

  for (const campaign of campaigns) {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secret}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ action: 'send_scheduled_campaign', campaignId: campaign.id }),
        cache: 'no-store',
        signal: AbortSignal.timeout(12 * 60 * 1000)
      });
      const text = await response.text();
      let body: Record<string, unknown> = {};
      try {
        const parsed: unknown = JSON.parse(text);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          body = parsed as Record<string, unknown>;
        }
      } catch {
        body = { error: 'Campaign worker returned an invalid response.' };
      }

      if (response.status >= 400 && response.status < 500) {
        const error = typeof body.error === 'string' ? body.error : `Scheduled campaign failed (HTTP ${response.status}).`;
        const { error: updateError } = await database.from('message_campaigns')
          .update({
            status: 'Failed',
            error_message: error.slice(0, 1000),
            schedule_claimed_at: null,
            sent_at: new Date().toISOString(),
            updated_at: new Date().toISOString()
          })
          .eq('id', campaign.id).eq('status', 'Sending');
        if (updateError) console.error('[MailhouseScheduler] Failed campaign status could not be saved:', updateError);
        results.push({ campaignId: campaign.id, status: 'Failed', error });
        continue;
      }

      if (!response.ok) {
        results.push({
          campaignId: campaign.id,
          status: 'Retrying',
          error: typeof body.error === 'string' ? body.error : `Campaign worker returned HTTP ${response.status}.`
        });
        continue;
      }
      results.push({
        campaignId: campaign.id,
        status: typeof body.status === 'string' ? body.status : 'Sent',
        sent: typeof body.delivered === 'number' ? body.delivered : undefined,
        failed: typeof body.failed === 'number' ? body.failed : undefined
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Scheduled campaign worker could not be reached.';
      console.error('[MailhouseScheduler] Scheduled campaign worker failed:', campaign.id, detail);
      results.push({ campaignId: campaign.id, status: 'Retrying', error: detail });
    }
  }

  const retrying = results.some(result => result.status === 'Retrying');
  return NextResponse.json({
    ok: !retrying,
    checked: campaigns.length,
    campaigns: results
  }, { status: retrying ? 503 : 200 });
}
