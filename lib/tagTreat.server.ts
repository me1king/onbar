import 'server-only';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createHmac, randomBytes } from 'node:crypto';
import { normalizeKenyanPhone } from '@/lib/spinCampaign';
import { calculateTagTreatDiscount } from '@/lib/tagTreatRules.mjs';

export const TAG_TREAT_CAMPAIGN_ID = 'tag-and-treat-pilot';
export const TAG_TREAT_REWARD_PREFIX = 'TT-';

export type TagTreatOrder = {
  id: number;
  user_id: string | null;
  session_id: string | null;
  customer_phone: string;
  status: string;
  tag_treat_customer_key: string | null;
};

export function createTagTreatClients() {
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

function getIdentitySecret() {
  const secret = process.env.TAG_TREAT_IDENTITY_SECRET?.trim()
    || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!secret) throw new Error('Tag & Treat identity signing is not configured.');
  return secret;
}

export function createTagTreatCustomerKey(phone: string) {
  const normalizedPhone = normalizeKenyanPhone(phone);
  if (!normalizedPhone) return null;
  return createHmac('sha256', getIdentitySecret())
    .update(`tag-treat:${normalizedPhone}`)
    .digest('hex');
}

export function createTagTreatRewardCode() {
  return `${TAG_TREAT_REWARD_PREFIX}${randomBytes(8).toString('hex').toUpperCase()}`;
}

export function isTagTreatRewardCode(value: string) {
  return /^TT-[A-F0-9]{16}$/.test(value);
}

export async function getTagTreatOrderAccess(
  request: Request,
  database: SupabaseClient,
  auth: SupabaseClient,
  orderId: number,
  sessionId: string
): Promise<
  | { ok: true; order: TagTreatOrder; userId: string | null }
  | { ok: false; status: number; error: string }
> {
  let userId: string | null = null;
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (token) {
    const { data, error } = await auth.auth.getUser(token);
    if (error || !data.user) return { ok: false, status: 401, error: 'Your sign-in session is invalid.' };
    userId = data.user.id;
  }

  const { data: order, error } = await database.from('orders')
    .select('id,user_id,session_id,customer_phone,status,tag_treat_customer_key')
    .eq('id', orderId)
    .maybeSingle();
  if (error) {
    console.error('[TagTreat] Could not load the customer order:', error);
    return {
      ok: false,
      status: 503,
      error: /tag_treat_customer_key|schema cache|does not exist/i.test(error.message)
        ? 'The Tag & Treat pilot is not installed. Apply supabase/TAG_AND_TREAT_PILOT_MIGRATION.sql.'
        : 'The order could not be verified. Please try again.'
    };
  }
  const isOwner = order && (
    (userId && order.user_id === userId)
    || (sessionId && order.session_id === sessionId)
  );
  if (!order || !isOwner) return { ok: false, status: 404, error: 'This order could not be verified for your browser or account.' };
  return { ok: true, order: order as TagTreatOrder, userId };
}

export async function validateTagTreatReward(
  database: SupabaseClient,
  code: string,
  customerKey: string,
  itemSubtotal: number
) {
  if (!isTagTreatRewardCode(code)) {
    return { ok: false as const, status: 400, error: 'Enter a valid Tag & Treat code.' };
  }
  const { data: claim, error: claimError } = await database.from('tag_treat_claims')
    .select('id,status,reward_code,reward_expires_at,reserved_order_id,reserved_at,redeemed_order_id,cohort_id')
    .eq('reward_code', code)
    .maybeSingle();
  if (claimError) {
    console.error('[TagTreat] Could not verify the reward claim:', claimError);
    return {
      ok: false as const,
      status: 503,
      error: /tag_treat_claims|schema cache|does not exist/i.test(claimError.message)
        ? 'The Tag & Treat pilot is not installed. Apply supabase/TAG_AND_TREAT_PILOT_MIGRATION.sql.'
        : 'The reward could not be verified. Try again.'
    };
  }
  if (!claim || claim.status !== 'approved' || Date.parse(claim.reward_expires_at) <= Date.now()) {
    return { ok: false as const, status: 400, error: 'This Tag & Treat code is invalid, pending review, or expired.' };
  }
  if (claim.redeemed_order_id) {
    return { ok: false as const, status: 409, error: 'This Tag & Treat reward has already been used.' };
  }

  const { data: cohort, error: cohortError } = await database.from('tag_treat_cohorts')
    .select('customer_key,campaign_id')
    .eq('id', claim.cohort_id)
    .maybeSingle();
  if (cohortError || !cohort) {
    console.error('[TagTreat] Could not load the reward owner:', cohortError);
    return { ok: false as const, status: 503, error: 'The reward owner could not be verified. Try again.' };
  }
  if (cohort.customer_key !== customerKey) {
    return { ok: false as const, status: 400, error: 'This Tag & Treat code belongs to a different customer phone number.' };
  }

  const { data: campaign, error: campaignError } = await database.from('tag_treat_campaigns')
    .select('minimum_order_ksh,reward_percent,reward_cap_ksh')
    .eq('id', cohort.campaign_id)
    .maybeSingle();
  if (campaignError || !campaign) {
    console.error('[TagTreat] Could not load reward rules:', campaignError);
    return { ok: false as const, status: 503, error: 'The reward rules could not be loaded. Try again.' };
  }
  const discount = calculateTagTreatDiscount(itemSubtotal, campaign);
  if (!discount) {
    return {
      ok: false as const,
      status: 400,
      error: `This reward requires an eligible item subtotal of at least KSh ${Number(campaign.minimum_order_ksh).toLocaleString('en-KE')}.`
    };
  }
  return {
    ok: true as const,
    claimId: claim.id as string,
    campaign,
    discount,
    expiresAt: claim.reward_expires_at as string
  };
}
