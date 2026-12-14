import { NextResponse } from 'next/server';
import { getMarketMerchantContext } from '@/lib/marketMerchantAuth.server';
import {
  validateManualAwardInput,
  validateMerchantProgramInput,
  validateMerchantRewardInput
} from '@/lib/merchantRewards.mjs';

export const dynamic = 'force-dynamic';

function isUuid(value: unknown): value is string {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function isMissingMigration(error: { code?: string; message?: string }) {
  return ['42P01', '42703', 'PGRST202', 'PGRST204', 'PGRST205'].includes(error.code || '')
    || /merchant_loyalty_|schema cache|does not exist|could not find the function/i.test(error.message || '');
}

function failure(error: { code?: string; message?: string }) {
  console.error('[MerchantRewards] Request failed:', error);
  if (isMissingMigration(error)) {
    return NextResponse.json({
      error: 'Merchant rewards are not installed. Apply MIDNIGHT_MARKET_FOUNDATION.sql, MERCHANT_SCOPED_REWARDS_MIGRATION.sql, then MERCHANT_REWARDS_INCENTIVES_MIGRATION.sql.'
    }, { status: 503 });
  }
  if (error.code === 'P0001' || error.code === '23505' || error.code === '22023') {
    return NextResponse.json({ error: error.message || 'This merchant rewards action could not be completed.' }, { status: 409 });
  }
  return NextResponse.json({ error: 'Merchant rewards could not be loaded or saved.' }, { status: 500 });
}

async function parseBody(request: Request) {
  try {
    return await request.json() as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function GET(request: Request) {
  const context = await getMarketMerchantContext(request);
  if ('response' in context) return context.response;

  const [programResult, rewardsResult, entriesResult] = await Promise.all([
    context.database.from('merchant_loyalty_programs')
      .select('merchant_id,enabled,points_per_100_ksh,updated_at,birthday_enabled,birthday_points,milestone_enabled,milestone_order_count,milestone_points,referral_enabled,referral_points,point_value_ksh,max_reward_cost_pct_of_margin,order_application_id')
      .eq('merchant_id', context.merchantId)
      .maybeSingle(),
    context.database.from('merchant_loyalty_rewards')
      .select('id,name,description,points_cost,cost_ksh,active,created_at,updated_at')
      .eq('merchant_id', context.merchantId)
      .order('created_at', { ascending: false }),
    context.database.from('merchant_loyalty_entries')
      .select('id,customer_user_id,entry_type,points_delta,source_reference,purchase_amount_ksh,points_per_100_ksh,reward_name_snapshot,redemption_code,redemption_status,description,created_at,fulfilled_at')
      .eq('merchant_id', context.merchantId)
      .order('created_at', { ascending: false })
      .limit(50)
  ]);
  const queryError = programResult.error || rewardsResult.error || entriesResult.error;
  if (queryError) return failure(queryError);
  const { data: linkedApplications, error: applicationsError } = await context.database
    .from('merchant_applications')
    .select('id,business_name')
    .eq('account_user_id', context.user.id)
    .eq('status', 'approved')
    .order('business_name');
  if (applicationsError) return failure(applicationsError);
  const verifiedEmail = context.user.email && context.user.email_confirmed_at
    ? context.user.email.trim().toLowerCase()
    : null;
  let emailApplications: { id: string; business_name: string }[] = [];
  if (verifiedEmail) {
    const { data, error } = await context.database
      .from('merchant_applications')
      .select('id,business_name')
      .eq('email', verifiedEmail)
      .eq('status', 'approved')
      .order('business_name');
    if (error) return failure(error);
    emailApplications = data || [];
  }
  const applications = [...new Map(
    [...(linkedApplications || []), ...emailApplications].map(application => [application.id, application])
  ).values()];

  return NextResponse.json({
    program: programResult.data || {
      merchant_id: context.merchantId,
      enabled: false,
      points_per_100_ksh: 10,
      birthday_enabled: false,
      birthday_points: 0,
      milestone_enabled: false,
      milestone_order_count: 0,
      milestone_points: 0,
      referral_enabled: false,
      referral_points: 0,
      point_value_ksh: null,
      max_reward_cost_pct_of_margin: 0,
      order_application_id: null,
      updated_at: null
    },
    applications: applications || [],
    rewards: rewardsResult.data || [],
    entries: entriesResult.data || []
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}

export async function PATCH(request: Request) {
  const context = await getMarketMerchantContext(request);
  if ('response' in context) return context.response;
  const body = await parseBody(request);
  if (!body) return NextResponse.json({ error: 'A valid merchant rewards update is required.' }, { status: 400 });
  const validated = validateMerchantProgramInput({
    enabled: body.enabled as boolean,
    pointsPer100Ksh: body.pointsPer100Ksh as number | string,
    birthdayEnabled: body.birthdayEnabled as boolean,
    birthdayPoints: body.birthdayPoints as number | string,
    milestoneEnabled: body.milestoneEnabled as boolean,
    milestoneOrderCount: body.milestoneOrderCount as number | string,
    milestonePoints: body.milestonePoints as number | string,
    referralEnabled: body.referralEnabled as boolean,
    referralPoints: body.referralPoints as number | string,
    pointValueKsh: body.pointValueKsh as number | string | null,
    maxRewardCostPctOfMargin: body.maxRewardCostPctOfMargin as number | string,
    orderApplicationId: body.orderApplicationId as string | null
  });
  if (!validated.ok) return NextResponse.json({ error: validated.error }, { status: 400 });

  if (validated.value.orderApplicationId) {
    const confirmedEmail = context.user.email && context.user.email_confirmed_at
      ? context.user.email.trim().toLowerCase()
      : null;
    const { data: application, error: applicationError } = await context.database
      .from('merchant_applications')
      .select('id')
      .eq('id', validated.value.orderApplicationId)
      .eq('status', 'approved')
      .maybeSingle();
    if (applicationError) return failure(applicationError);
    const accountMatch = application && await context.database.from('merchant_applications')
      .select('id')
      .eq('id', application.id)
      .eq('account_user_id', context.user.id)
      .maybeSingle();
    const emailMatch = application && confirmedEmail
      ? await context.database.from('merchant_applications')
        .select('id')
        .eq('id', application.id)
        .eq('email', confirmedEmail)
        .maybeSingle()
      : null;
    if (accountMatch?.error) return failure(accountMatch.error);
    if (emailMatch?.error) return failure(emailMatch.error);
    if (!application || (!accountMatch?.data && !emailMatch?.data)) {
      return NextResponse.json({ error: 'Choose an approved order source linked to your verified account.' }, { status: 403 });
    }

    const { data: existingLink, error: linkError } = await context.database
      .from('merchant_loyalty_programs')
      .select('merchant_id')
      .eq('order_application_id', validated.value.orderApplicationId)
      .neq('merchant_id', context.merchantId)
      .maybeSingle();
    if (linkError) return failure(linkError);
    if (existingLink) {
      return NextResponse.json({ error: 'This order source is already linked to another Merchant Studio rewards program.' }, { status: 409 });
    }
  }

  const { data, error } = await context.database.from('merchant_loyalty_programs').upsert({
    merchant_id: context.merchantId,
    enabled: validated.value.enabled,
    points_per_100_ksh: validated.value.pointsPer100Ksh,
    birthday_enabled: validated.value.birthdayEnabled,
    birthday_points: validated.value.birthdayPoints,
    milestone_enabled: validated.value.milestoneEnabled,
    milestone_order_count: validated.value.milestoneOrderCount,
    milestone_points: validated.value.milestonePoints,
    referral_enabled: validated.value.referralEnabled,
    referral_points: validated.value.referralPoints,
    point_value_ksh: validated.value.pointValueKsh,
    max_reward_cost_pct_of_margin: validated.value.maxRewardCostPctOfMargin,
    order_application_id: validated.value.orderApplicationId,
    updated_by: context.user.id,
    updated_at: new Date().toISOString()
  }, { onConflict: 'merchant_id' })
    .select('merchant_id,enabled,points_per_100_ksh,updated_at,birthday_enabled,birthday_points,milestone_enabled,milestone_order_count,milestone_points,referral_enabled,referral_points,point_value_ksh,max_reward_cost_pct_of_margin,order_application_id')
    .single();
  if (error) return failure(error);
  return NextResponse.json({ ok: true, program: data });
}

export async function POST(request: Request) {
  const context = await getMarketMerchantContext(request);
  if ('response' in context) return context.response;
  const body = await parseBody(request);
  if (!body || typeof body.action !== 'string') {
    return NextResponse.json({ error: 'A valid merchant rewards action is required.' }, { status: 400 });
  }

  if (body.action === 'manual-award') {
    const validated = validateManualAwardInput({
      customerUserId: body.customerUserId as string,
      sourceReference: body.sourceReference as string,
      purchaseAmountKsh: body.purchaseAmountKsh as number | string,
      note: body.note as string
    });
    if (!validated.ok) return NextResponse.json({ error: validated.error }, { status: 400 });
    const { data, error } = await context.database.rpc('award_merchant_loyalty_points', {
      merchant_input: context.merchantId,
      customer_input: validated.value.customerUserId,
      actor_input: context.user.id,
      source_reference_input: validated.value.sourceReference,
      purchase_amount_ksh_input: validated.value.purchaseAmountKsh,
      note_input: validated.value.note
    });
    if (error) return failure(error);
    return NextResponse.json({ ok: true, ...data?.[0] });
  }

  if (body.action === 'save-reward') {
    const validated = validateMerchantRewardInput({
      name: body.name as string,
      description: body.description as string | undefined,
      pointsCost: body.pointsCost as number | string,
      costKsh: body.costKsh as number | string
    });
    if (!validated.ok) return NextResponse.json({ error: validated.error }, { status: 400 });

    const values = {
      merchant_id: context.merchantId,
      name: validated.value.name,
      description: validated.value.description,
      points_cost: validated.value.pointsCost,
      cost_ksh: validated.value.costKsh,
      active: true,
      updated_by: context.user.id,
      updated_at: new Date().toISOString()
    };
    if (body.rewardId !== undefined) {
      if (!isUuid(body.rewardId)) return NextResponse.json({ error: 'Choose a valid reward.' }, { status: 400 });
      const { data: existing, error: existingError } = await context.database.from('merchant_loyalty_rewards')
        .select('id')
        .eq('id', body.rewardId)
        .eq('merchant_id', context.merchantId)
        .maybeSingle();
      if (existingError) return failure(existingError);
      if (!existing) return NextResponse.json({ error: 'Reward not found for this merchant.' }, { status: 404 });
      const { data, error } = await context.database.from('merchant_loyalty_rewards')
        .update(values)
        .eq('id', existing.id)
        .eq('merchant_id', context.merchantId)
        .select('id,name,description,points_cost,cost_ksh,active,created_at,updated_at')
        .single();
      if (error) return failure(error);
      return NextResponse.json({ ok: true, reward: data });
    }

    const { data, error } = await context.database.from('merchant_loyalty_rewards')
      .insert(values)
      .select('id,name,description,points_cost,cost_ksh,active,created_at,updated_at')
      .single();
    if (error) return failure(error);
    return NextResponse.json({ ok: true, reward: data });
  }

  if (body.action === 'deactivate-reward') {
    if (!isUuid(body.rewardId)) return NextResponse.json({ error: 'Choose a valid reward.' }, { status: 400 });
    const { data, error } = await context.database.from('merchant_loyalty_rewards')
      .update({ active: false, updated_by: context.user.id, updated_at: new Date().toISOString() })
      .eq('id', body.rewardId)
      .eq('merchant_id', context.merchantId)
      .select('id')
      .maybeSingle();
    if (error) return failure(error);
    if (!data) return NextResponse.json({ error: 'Reward not found for this merchant.' }, { status: 404 });
    return NextResponse.json({ ok: true });
  }

  if (body.action === 'fulfill-redemption') {
    if (!isUuid(body.entryId)) return NextResponse.json({ error: 'Choose a valid redemption.' }, { status: 400 });
    const { data, error } = await context.database.rpc('fulfill_merchant_loyalty_redemption', {
      merchant_input: context.merchantId,
      entry_input: body.entryId,
      actor_input: context.user.id
    });
    if (error) return failure(error);
    return NextResponse.json({ ok: true, ...data?.[0] });
  }

  return NextResponse.json({ error: 'Unknown merchant rewards action.' }, { status: 400 });
}
