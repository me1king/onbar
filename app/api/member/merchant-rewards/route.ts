import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import {
  validateMerchantReferralCode,
  validateMerchantRewardPreferences
} from '@/lib/merchantRewards.mjs';

export const dynamic = 'force-dynamic';

type MerchantProgram = {
  merchant_id: string;
  enabled: boolean;
  points_per_100_ksh: number;
  updated_at: string;
};
type MerchantEntry = {
  id: string;
  merchant_id: string;
  entry_type: string;
  points_delta: number;
  source_reference: string | null;
  purchase_amount_ksh: number | string | null;
  points_per_100_ksh: number | null;
  reward_name_snapshot: string | null;
  redemption_code: string | null;
  redemption_status: string | null;
  description: string;
  created_at: string;
  fulfilled_at: string | null;
};
type MerchantBalance = { merchant_id: string; balance: number | string };

function getClients() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const publicKey = (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )?.trim();
  if (!url || !serviceKey || !publicKey) return null;
  return {
    auth: createClient(url, publicKey, { auth: { autoRefreshToken: false, persistSession: false } }),
    database: createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } })
  };
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

async function getMember(request: Request) {
  const clients = getClients();
  if (!clients) return { response: NextResponse.json({ error: 'Merchant rewards are not configured.' }, { status: 503 }) };
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return { response: NextResponse.json({ error: 'Sign in to view merchant rewards.' }, { status: 401 }) };
  const { data, error } = await clients.auth.auth.getUser(token);
  if (error || !data.user) return { response: NextResponse.json({ error: 'Your sign-in session is invalid.' }, { status: 401 }) };
  return { database: clients.database, user: data.user };
}

function failure(error: { code?: string; message?: string }) {
  console.error('[MemberMerchantRewards] Request failed:', error);
  if (['42P01', '42703', 'PGRST202', 'PGRST204', 'PGRST205'].includes(error.code || '')
    || /merchant_loyalty_|schema cache|does not exist|could not find the function/i.test(error.message || '')) {
    return NextResponse.json({
      error: 'Merchant rewards incentives are not installed. Apply MIDNIGHT_MARKET_FOUNDATION.sql, MERCHANT_SCOPED_REWARDS_MIGRATION.sql, then MERCHANT_REWARDS_INCENTIVES_MIGRATION.sql.'
    }, { status: 503 });
  }
  if (error.code === 'P0001' || error.code === '23505' || error.code === '22023') {
    return NextResponse.json({ error: error.message || 'This merchant reward action could not be completed.' }, { status: 409 });
  }
  return NextResponse.json({ error: 'Merchant rewards could not be loaded or redeemed.' }, { status: 500 });
}

export async function GET(request: Request) {
  const member = await getMember(request);
  if ('response' in member) return member.response;

  const [programsResult, entriesResult, balancesResult] = await Promise.all([
    member.database.from('merchant_loyalty_programs')
      .select('merchant_id,enabled,points_per_100_ksh,updated_at,birthday_enabled,milestone_enabled,referral_enabled')
      .order('updated_at', { ascending: false }),
    member.database.from('merchant_loyalty_entries')
      .select('id,merchant_id,entry_type,points_delta,source_reference,purchase_amount_ksh,points_per_100_ksh,reward_name_snapshot,redemption_code,redemption_status,description,created_at,fulfilled_at')
      .eq('customer_user_id', member.user.id)
      .order('created_at', { ascending: false })
      .limit(100),
    member.database.rpc('get_member_merchant_loyalty_balances', {
      customer_input: member.user.id
    })
  ]);
  const queryError = programsResult.error || entriesResult.error || balancesResult.error;
  if (queryError) return failure(queryError);

  const programs = (programsResult.data || []) as MerchantProgram[];
  const entries = (entriesResult.data || []) as MerchantEntry[];
  const balances = (balancesResult.data || []) as MerchantBalance[];
  const merchantIds = [...new Set([
    ...programs.map(program => program.merchant_id),
    ...entries.map(entry => entry.merchant_id),
    ...balances.map(balance => balance.merchant_id)
  ])];
  if (!merchantIds.length) {
    return NextResponse.json({ programs: [], entries: [] }, {
      headers: { 'Cache-Control': 'private, no-store, max-age=0' }
    });
  }

  const [merchantsResult, rewardsResult, consentsResult, referralCodesResult] = await Promise.all([
    member.database.from('mm_merchants')
      .select('id,name,slug,status')
      .in('id', merchantIds),
    member.database.from('merchant_loyalty_rewards')
      .select('id,merchant_id,name,description,points_cost,active')
      .in('merchant_id', merchantIds)
      .eq('active', true)
      .order('points_cost'),
    member.database.from('merchant_loyalty_customer_consents')
      .select('merchant_id,birthday_opt_in,milestone_opt_in,referral_opt_in')
      .eq('customer_user_id', member.user.id)
      .in('merchant_id', merchantIds),
    member.database.from('merchant_loyalty_referral_codes')
      .select('merchant_id,code')
      .eq('customer_user_id', member.user.id)
      .in('merchant_id', merchantIds)
  ]);
  const relatedError = merchantsResult.error || rewardsResult.error || consentsResult.error || referralCodesResult.error;
  if (relatedError) return failure(relatedError);
  const merchantById = new Map((merchantsResult.data || []).map(merchant => [merchant.id, merchant]));
  const consentByMerchant = new Map((consentsResult.data || []).map(consent => [consent.merchant_id, consent]));
  const referralCodeByMerchant = new Map((referralCodesResult.data || []).map(referral => [referral.merchant_id, referral.code]));
  const balanceByMerchant = new Map(balances.map(balance => [balance.merchant_id, Number(balance.balance || 0)]));
  const rewardsByMerchant = new Map<string, typeof rewardsResult.data>();
  for (const reward of rewardsResult.data || []) {
    const rewards = rewardsByMerchant.get(reward.merchant_id) || [];
    rewards.push(reward);
    rewardsByMerchant.set(reward.merchant_id, rewards);
  }

  const customerPrograms = programs
    .filter(program => {
      const merchant = merchantById.get(program.merchant_id);
      return Boolean(merchant && (
        (program.enabled && merchant.status === 'approved')
        || entries.some(entry => entry.merchant_id === program.merchant_id)
      ));
    })
    .map(program => ({
      ...program,
      merchant: merchantById.get(program.merchant_id) || null,
      balance: balanceByMerchant.get(program.merchant_id) || 0,
      preferences: {
        birthday: consentByMerchant.get(program.merchant_id)?.birthday_opt_in || false,
        milestone: consentByMerchant.get(program.merchant_id)?.milestone_opt_in || false,
        referral: consentByMerchant.get(program.merchant_id)?.referral_opt_in || false,
        referralCode: referralCodeByMerchant.get(program.merchant_id) || null
      },
      rewards: program.enabled && merchantById.get(program.merchant_id)?.status === 'approved'
        ? rewardsByMerchant.get(program.merchant_id) || []
        : []
    }))
    .filter(program => program.merchant);
  return NextResponse.json({
    programs: customerPrograms,
    entries: entries.filter(entry => merchantById.has(entry.merchant_id))
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}

export async function POST(request: Request) {
  const member = await getMember(request);
  if ('response' in member) return member.response;
  let body: {
    action?: unknown;
    merchantId?: unknown;
    rewardId?: unknown;
    requestKey?: unknown;
    birthday?: unknown;
    milestone?: unknown;
    referral?: unknown;
    referralCode?: unknown;
  };
  try {
    body = await request.json() as typeof body;
  } catch {
    return NextResponse.json({ error: 'A valid merchant rewards action is required.' }, { status: 400 });
  }
  if (body.action === 'save-preferences') {
    if (!isUuid(body.merchantId)) return NextResponse.json({ error: 'Choose a valid merchant rewards program.' }, { status: 400 });
    if (typeof body.birthday !== 'boolean'
      || typeof body.milestone !== 'boolean'
      || typeof body.referral !== 'boolean') {
      return NextResponse.json({ error: 'Choose your opt-in settings for each merchant reward type.' }, { status: 400 });
    }
    const validated = validateMerchantRewardPreferences({
      birthday: body.birthday,
      milestone: body.milestone,
      referral: body.referral
    });
    if (!validated.ok) return NextResponse.json({ error: validated.error }, { status: 400 });
    const { data, error } = await member.database.rpc('set_member_merchant_reward_preferences', {
      merchant_input: body.merchantId,
      customer_input: member.user.id,
      birthday_input: validated.value.birthday === true,
      milestone_input: validated.value.milestone === true,
      referral_input: validated.value.referral === true
    });
    if (error) return failure(error);
    return NextResponse.json({ ok: true, ...data?.[0] }, {
      headers: { 'Cache-Control': 'private, no-store, max-age=0' }
    });
  }
  if (body.action === 'accept-referral') {
    if (!isUuid(body.merchantId)) return NextResponse.json({ error: 'Choose a valid merchant rewards program.' }, { status: 400 });
    const validated = validateMerchantReferralCode(body.referralCode);
    if (!validated.ok) return NextResponse.json({ error: validated.error }, { status: 400 });
    const { data, error } = await member.database.rpc('accept_member_merchant_referral', {
      merchant_input: body.merchantId,
      customer_input: member.user.id,
      referral_code_input: validated.value
    });
    if (error) return failure(error);
    return NextResponse.json({ ok: true, ...data?.[0] }, {
      headers: { 'Cache-Control': 'private, no-store, max-age=0' }
    });
  }
  if (!isUuid(body.merchantId) || !isUuid(body.rewardId) || !isUuid(body.requestKey)) {
    return NextResponse.json({ error: 'Choose a valid merchant reward and retry the redemption.' }, { status: 400 });
  }

  const redemptionCode = `MR-${randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`;
  const { data, error } = await member.database.rpc('redeem_merchant_loyalty_reward', {
    merchant_input: body.merchantId,
    customer_input: member.user.id,
    reward_input: body.rewardId,
    request_key_input: body.requestKey,
    redemption_code_input: redemptionCode
  });
  if (error) return failure(error);
  return NextResponse.json({ ok: true, ...data?.[0] }, {
    headers: { 'Cache-Control': 'private, no-store, max-age=0' }
  });
}
