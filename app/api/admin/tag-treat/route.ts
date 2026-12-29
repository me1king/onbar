import { NextResponse } from 'next/server';
import { getAdminSession, hasAdminPermission, isSameOriginRequest } from '@/lib/adminAccess.server';
import { createTagTreatClients, createTagTreatRewardCode, TAG_TREAT_CAMPAIGN_ID } from '@/lib/tagTreat.server';

export const dynamic = 'force-dynamic';

function isMissingPilotSchema(message: string) {
  return /tag_treat_|tag-treat-proofs|schema cache|does not exist/i.test(message);
}

export async function GET() {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Admin access is required.' }, { status: 401 });
  if (!hasAdminPermission(session, 'can_manage_marketing')) {
    return NextResponse.json({ error: 'Marketing permission is required to review Tag & Treat claims.' }, { status: 403 });
  }
  const clients = createTagTreatClients();
  if (!clients) return NextResponse.json({ error: 'Tag & Treat reporting is not configured.' }, { status: 503 });

  const { data: campaign, error: campaignError } = await clients.database.from('tag_treat_campaigns')
    .select('id,title,is_active,starts_at,max_participants,arm_size,reward_percent,reward_cap_ksh,minimum_order_ksh,reward_valid_days')
    .eq('id', TAG_TREAT_CAMPAIGN_ID)
    .maybeSingle();
  if (campaignError || !campaign) {
    console.error('[AdminTagTreat] Could not load the pilot:', campaignError);
    return NextResponse.json({
      error: campaignError && isMissingPilotSchema(campaignError.message)
        ? 'The Tag & Treat pilot is not installed. Apply supabase/TAG_AND_TREAT_PILOT_MIGRATION.sql.'
        : 'Tag & Treat reporting could not be loaded.'
    }, { status: 503 });
  }

  const [cohortResult, claimResult] = await Promise.all([
    clients.database.from('tag_treat_cohorts')
      .select('id,customer_key,first_order_id,arm,slot_number,assigned_at')
      .eq('campaign_id', TAG_TREAT_CAMPAIGN_ID)
      .order('assigned_at', { ascending: false })
      .limit(campaign.max_participants),
    clients.database.from('tag_treat_claims')
      .select('id,cohort_id,source_order_id,platform,social_handle,proof_path,purchase_reason,repost_permission,status,reward_code,reward_expires_at,reserved_order_id,redeemed_order_id,redeemed_at,rejection_reason,submitted_at,reviewed_at,reviewed_by')
      .order('submitted_at', { ascending: false })
      .limit(campaign.max_participants)
  ]);
  const loadError = cohortResult.error || claimResult.error;
  if (loadError) {
    console.error('[AdminTagTreat] Could not load pilot records:', loadError);
    return NextResponse.json({
      error: isMissingPilotSchema(loadError.message)
        ? 'The Tag & Treat pilot is not installed. Apply supabase/TAG_AND_TREAT_PILOT_MIGRATION.sql.'
        : 'Tag & Treat records could not be loaded.'
    }, { status: 503 });
  }

  const cohorts = cohortResult.data || [];
  const claims = claimResult.data || [];
  const firstOrderIds = cohorts.map(cohort => Number(cohort.first_order_id));
  const customerKeys = [...new Set(cohorts.map(cohort => cohort.customer_key))];
  const [ordersResult, repeatOrdersResult] = await Promise.all([
    firstOrderIds.length
      ? clients.database.from('orders')
        .select('id,customer_name,customer_phone,created_at,status,total_price')
        .in('id', firstOrderIds)
      : Promise.resolve({ data: [], error: null }),
    customerKeys.length
      ? clients.database.from('orders')
        .select('id,tag_treat_customer_key,status,total_price,created_at')
        .in('tag_treat_customer_key', customerKeys)
        .gte('created_at', campaign.starts_at)
        .order('created_at', { ascending: true })
        .limit(10_000)
      : Promise.resolve({ data: [], error: null })
  ]);
  const orderError = ordersResult.error || repeatOrdersResult.error;
  if (orderError) {
    console.error('[AdminTagTreat] Could not load campaign order outcomes:', orderError);
    return NextResponse.json({
      error: isMissingPilotSchema(orderError.message)
        ? 'The Tag & Treat pilot is not installed. Apply supabase/TAG_AND_TREAT_PILOT_MIGRATION.sql.'
        : 'Tag & Treat order outcomes could not be loaded.'
    }, { status: 503 });
  }

  const orderById = new Map((ordersResult.data || []).map(order => [Number(order.id), order]));
  const cohortByKey = new Map(cohorts.map(cohort => [cohort.customer_key, cohort]));
  const repeatByCohort = new Map<string, { customers: Set<string>; orders: number; revenue: number }>();
  const completedStatuses = new Set(['Paid', 'Delivered', 'Completed']);
  for (const order of repeatOrdersResult.data || []) {
    const cohort = cohortByKey.get(order.tag_treat_customer_key || '');
    if (!cohort || Number(order.id) === Number(cohort.first_order_id) || !completedStatuses.has(order.status || '')) continue;
    const outcome = repeatByCohort.get(cohort.id) || { customers: new Set<string>(), orders: 0, revenue: 0 };
    outcome.customers.add(cohort.id);
    outcome.orders += 1;
    const revenue = Number(order.total_price);
    if (Number.isFinite(revenue) && revenue > 0) outcome.revenue += revenue;
    repeatByCohort.set(cohort.id, outcome);
  }

  const arms = (['treatment', 'control'] as const).map(arm => {
    const members = cohorts.filter(cohort => cohort.arm === arm);
    const returned = members.filter(cohort => repeatByCohort.has(cohort.id));
    const repeatOrders = members.reduce((sum, cohort) => sum + (repeatByCohort.get(cohort.id)?.orders || 0), 0);
    const repeatRevenue = members.reduce((sum, cohort) => sum + (repeatByCohort.get(cohort.id)?.revenue || 0), 0);
    const matureMembers = members.filter(cohort => Date.parse(cohort.assigned_at) <= Date.now() - 30 * 24 * 60 * 60 * 1000);
    const matureReturned = matureMembers.filter(cohort => repeatByCohort.has(cohort.id));
    return {
      arm,
      participants: members.length,
      repeatCustomers: returned.length,
      repeatOrders,
      repeatRevenueKsh: Math.round(repeatRevenue),
      repeatRate: members.length ? Math.round(returned.length / members.length * 100) : null,
      matureParticipants: matureMembers.length,
      matureRepeatRate: matureMembers.length ? Math.round(matureReturned.length / matureMembers.length * 100) : null
    };
  });

  const claimStats = {
    pending: claims.filter(claim => claim.status === 'pending').length,
    approved: claims.filter(claim => claim.status === 'approved').length,
    rejected: claims.filter(claim => claim.status === 'rejected').length,
    redeemed: claims.filter(claim => Boolean(claim.redeemed_order_id)).length
  };
  const platformStats = ['instagram', 'facebook', 'whatsapp'].map(platform => ({
    platform,
    submissions: claims.filter(claim => claim.platform === platform).length,
    approved: claims.filter(claim => claim.platform === platform && claim.status === 'approved').length,
    redeemed: claims.filter(claim => claim.platform === platform && Boolean(claim.redeemed_order_id)).length
  }));
  const canViewSensitive = hasAdminPermission(session, 'can_view_sensitive_data');
  const signedClaims = await Promise.all(claims.map(async claim => {
    const order = orderById.get(Number(claim.source_order_id));
    const signedProof = await clients.database.storage.from('tag-treat-proofs')
      .createSignedUrl(claim.proof_path, 10 * 60);
    const digits = (order?.customer_phone || '').replace(/\D/g, '');
    return {
      proofError: signedProof.error?.message || null,
      id: claim.id,
      orderId: Number(claim.source_order_id),
      customerName: order?.customer_name || 'Customer',
      customerPhone: canViewSensitive ? order?.customer_phone || null : null,
      customerPhoneSuffix: digits.length >= 4 ? digits.slice(-4) : null,
      platform: claim.platform,
      socialHandle: claim.social_handle,
      proofUrl: signedProof.data?.signedUrl || '',
      purchaseReason: claim.purchase_reason,
      repostPermission: claim.repost_permission,
      status: claim.status,
      rewardCode: claim.reward_code,
      rewardExpiresAt: claim.reward_expires_at,
      reservedOrderId: claim.reserved_order_id ? Number(claim.reserved_order_id) : null,
      redeemedOrderId: claim.redeemed_order_id ? Number(claim.redeemed_order_id) : null,
      redeemedAt: claim.redeemed_at,
      rejectionReason: claim.rejection_reason,
      submittedAt: claim.submitted_at,
      reviewedAt: claim.reviewed_at,
      reviewedBy: claim.reviewed_by
    };
  }));
  const failedProof = signedClaims.find(claim => !claim.proofUrl || claim.proofError);
  if (failedProof) {
    console.error('[AdminTagTreat] Could not create a private proof review link:', failedProof.proofError);
    return NextResponse.json({ error: 'A private proof screenshot could not be opened for review. Try refreshing the page.' }, { status: 503 });
  }
  const enrichedClaims = signedClaims.map(({ proofError, ...claim }) => {
    void proofError;
    return claim;
  });

  return NextResponse.json({
    campaign,
    cohorts: {
      total: cohorts.length,
      treatment: arms[0].participants,
      control: arms[1].participants,
      remaining: Math.max(0, campaign.max_participants - cohorts.length)
    },
    arms,
    claims: claimStats,
    platforms: platformStats,
    canViewSensitive,
    claimsList: enrichedClaims,
    outcomesTruncated: (repeatOrdersResult.data || []).length === 10_000
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}

export async function PATCH(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  }
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Admin access is required.' }, { status: 401 });
  if (!hasAdminPermission(session, 'can_manage_marketing')) {
    return NextResponse.json({ error: 'Marketing permission is required to review Tag & Treat claims.' }, { status: 403 });
  }
  const clients = createTagTreatClients();
  if (!clients) return NextResponse.json({ error: 'Tag & Treat review is not configured.' }, { status: 503 });

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'A valid claim review is required.' }, { status: 400 });
  }
  const claimId = typeof body.claimId === 'string' ? body.claimId : '';
  const decision = body.decision;
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : '';
  if (!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(claimId)
    || (decision !== 'approve' && decision !== 'reject')
    || (decision === 'reject' && reason.length < 3)) {
    return NextResponse.json({ error: 'Choose approve or provide a short rejection reason.' }, { status: 400 });
  }

  const { data: claim, error: claimError } = await clients.database.from('tag_treat_claims')
    .select('id,status')
    .eq('id', claimId)
    .maybeSingle();
  if (claimError || !claim) {
    console.error('[AdminTagTreat] Could not load the claim to review:', claimError);
    return NextResponse.json({
      error: claimError && isMissingPilotSchema(claimError.message)
        ? 'The Tag & Treat pilot is not installed. Apply supabase/TAG_AND_TREAT_PILOT_MIGRATION.sql.'
        : 'That Tag & Treat claim could not be found.'
    }, { status: claimError ? 503 : 404 });
  }
  if (claim.status !== 'pending') {
    return NextResponse.json({ error: 'This claim has already been reviewed.' }, { status: 409 });
  }

  let update: Record<string, unknown>;
  let rewardCode: string | null = null;
  let rewardExpiresAt: string | null = null;
  if (decision === 'approve') {
    const { data: campaign, error: campaignError } = await clients.database.from('tag_treat_campaigns')
      .select('reward_valid_days')
      .eq('id', TAG_TREAT_CAMPAIGN_ID)
      .maybeSingle();
    if (campaignError || !campaign) {
      console.error('[AdminTagTreat] Could not load reward expiry rules:', campaignError);
      return NextResponse.json({ error: 'Tag & Treat reward settings could not be loaded.' }, { status: 503 });
    }
    rewardCode = createTagTreatRewardCode();
    rewardExpiresAt = new Date(Date.now() + Number(campaign.reward_valid_days) * 24 * 60 * 60 * 1000).toISOString();
    update = {
      status: 'approved',
      reward_code: rewardCode,
      reward_expires_at: rewardExpiresAt,
      rejection_reason: null,
      reviewed_at: new Date().toISOString(),
      reviewed_by: session.email || session.role
    };
  } else {
    update = {
      status: 'rejected',
      rejection_reason: reason,
      reviewed_at: new Date().toISOString(),
      reviewed_by: session.email || session.role
    };
  }

  const { data: saved, error: updateError } = await clients.database.from('tag_treat_claims')
    .update(update)
    .eq('id', claimId)
    .eq('status', 'pending')
    .select('id')
    .maybeSingle();
  if (updateError || !saved) {
    console.error('[AdminTagTreat] Could not save the claim decision:', updateError);
    return NextResponse.json({
      error: updateError && isMissingPilotSchema(updateError.message)
        ? 'The Tag & Treat pilot is not installed. Apply supabase/TAG_AND_TREAT_PILOT_MIGRATION.sql.'
        : updateError ? 'The claim decision could not be saved.' : 'Another reviewer already handled this claim.'
    }, { status: updateError ? 503 : 409 });
  }
  return NextResponse.json({
    ok: true,
    decision,
    rewardCode,
    rewardExpiresAt
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}
