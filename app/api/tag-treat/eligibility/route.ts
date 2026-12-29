import { NextResponse } from 'next/server';
import { isSameOriginRequest } from '@/lib/adminAccess.server';
import {
  createTagTreatClients,
  getTagTreatOrderAccess,
  TAG_TREAT_CAMPAIGN_ID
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
    return NextResponse.json({ error: 'A valid order is required.' }, { status: 400 });
  }
  const orderId = Number(body.orderId);
  const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
  if (!Number.isSafeInteger(orderId) || orderId <= 0 || sessionId.length > 160) {
    return NextResponse.json({ error: 'A valid order is required.' }, { status: 400 });
  }

  const access = await getTagTreatOrderAccess(
    request,
    clients.database,
    clients.auth,
    orderId,
    sessionId
  );
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status });
  if (!['Paid', 'Delivered', 'Completed'].includes(access.order.status)) {
    return NextResponse.json({ error: 'Tag & Treat opens after payment is confirmed.' }, { status: 409 });
  }
  if (!access.order.tag_treat_customer_key) {
    return NextResponse.json({
      error: 'This order predates the Tag & Treat pilot and is not part of its test.'
    }, { status: 409 });
  }

  const { data: existingCohort, error: cohortError } = await clients.database.from('tag_treat_cohorts')
    .select('id,arm,slot_number,first_order_id')
    .eq('campaign_id', TAG_TREAT_CAMPAIGN_ID)
    .eq('customer_key', access.order.tag_treat_customer_key)
    .maybeSingle();
  if (cohortError) {
    console.error('[TagTreat] Could not load the experiment assignment:', cohortError);
    return NextResponse.json({
      error: /tag_treat_cohorts|schema cache|does not exist/i.test(cohortError.message)
        ? 'The Tag & Treat pilot is not installed. Apply supabase/TAG_AND_TREAT_PILOT_MIGRATION.sql.'
        : 'Your experiment assignment could not be loaded.'
    }, { status: 503 });
  }

  let cohort = existingCohort;
  if (!cohort) {
    const { data, error } = await clients.database.rpc('enroll_tag_treat_customer', {
      campaign_id_input: TAG_TREAT_CAMPAIGN_ID,
      customer_key_input: access.order.tag_treat_customer_key,
      order_id_input: access.order.id
    });
    if (error) {
      console.error('[TagTreat] Could not assign the experiment cohort:', error);
      return NextResponse.json({
        error: /enroll_tag_treat_customer|schema cache|does not exist/i.test(error.message)
          ? 'The Tag & Treat pilot is not installed. Apply supabase/TAG_AND_TREAT_PILOT_MIGRATION.sql.'
          : 'Your experiment assignment could not be created.'
      }, { status: 503 });
    }
    const assignment = Array.isArray(data) ? data[0] : data;
    if (!assignment?.arm) {
      return NextResponse.json({ arm: null, campaignFull: true }, {
        headers: { 'Cache-Control': 'private, no-store, max-age=0' }
      });
    }
    const { data: savedCohort, error: savedCohortError } = await clients.database.from('tag_treat_cohorts')
      .select('id,arm,slot_number,first_order_id')
      .eq('campaign_id', TAG_TREAT_CAMPAIGN_ID)
      .eq('customer_key', access.order.tag_treat_customer_key)
      .maybeSingle();
    if (savedCohortError || !savedCohort) {
      console.error('[TagTreat] Could not load the saved experiment assignment:', savedCohortError);
      return NextResponse.json({ error: 'Your experiment assignment could not be loaded.' }, { status: 503 });
    }
    cohort = savedCohort;
  }

  const { data: claim, error: claimError } = await clients.database.from('tag_treat_claims')
    .select('id,platform,status,reward_code,reward_expires_at,redeemed_order_id,rejection_reason')
    .eq('cohort_id', cohort.id)
    .maybeSingle();
  if (claimError) {
    console.error('[TagTreat] Could not load the reward claim:', claimError);
    return NextResponse.json({
      error: /tag_treat_claims|schema cache|does not exist/i.test(claimError.message)
        ? 'The Tag & Treat pilot is not installed. Apply supabase/TAG_AND_TREAT_PILOT_MIGRATION.sql.'
        : 'Your reward status could not be loaded.'
    }, { status: 503 });
  }
  const { data: campaign, error: campaignError } = await clients.database.from('tag_treat_campaigns')
    .select('minimum_order_ksh,reward_percent,reward_cap_ksh,reward_valid_days')
    .eq('id', TAG_TREAT_CAMPAIGN_ID)
    .maybeSingle();
  if (campaignError || !campaign) {
    console.error('[TagTreat] Could not load the pilot rules:', campaignError);
    return NextResponse.json({ error: 'Tag & Treat rules could not be loaded.' }, { status: 503 });
  }

  return NextResponse.json({
    arm: cohort.arm,
    slotNumber: cohort.slot_number,
    firstOrder: Number(cohort.first_order_id) === orderId,
    campaign,
    claim: claim ? {
      id: claim.id,
      platform: claim.platform,
      status: claim.status,
      rewardCode: claim.status === 'approved' && !claim.redeemed_order_id
        && Date.parse(claim.reward_expires_at) > Date.now()
        ? claim.reward_code
        : null,
      expiresAt: claim.reward_expires_at,
      redeemed: Boolean(claim.redeemed_order_id),
      rejectionReason: claim.rejection_reason
    } : null
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}
