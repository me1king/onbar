import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import {
  DEFAULT_MERCHANT_BILLING_COPY,
  getExpectedMerchantPilotReviews,
  merchantBillingPlans,
  MERCHANT_REVIEW_INTERVAL_DAYS,
  MERCHANT_TRIAL_DAYS,
  normalizeMerchantBillingCopy
} from '@/lib/merchantBilling';

export const dynamic = 'force-dynamic';

export async function GET() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceKey) {
    return NextResponse.json({ error: 'Current merchant pricing is not configured.' }, { status: 503 });
  }

  const database = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  const { data, error } = await database.from('settings')
    .select('value')
    .eq('key', 'merchant_billing_config')
    .maybeSingle();
  if (error) {
    console.error('[MerchantBillingPlans] Could not load public merchant prices:', error);
    return NextResponse.json({ error: 'Current merchant pricing could not be loaded.' }, { status: 503 });
  }

  const copy = normalizeMerchantBillingCopy(data?.value ?? DEFAULT_MERCHANT_BILLING_COPY);
  return NextResponse.json({
    plans: merchantBillingPlans.map(plan => ({
      id: plan.id,
      name: plan.name,
      locationAllowance: plan.locationAllowance,
      monthlyPriceKes: copy.planMonthlyPricesKes[plan.id],
      benefits: copy.planBenefits[plan.id]
    })),
    pilot: {
      trialDays: MERCHANT_TRIAL_DAYS,
      reviewIntervalDays: MERCHANT_REVIEW_INTERVAL_DAYS,
      expectedReviews: getExpectedMerchantPilotReviews(MERCHANT_TRIAL_DAYS),
      activationRequired: true
    },
    billingNotes: [
      'Self-service subscriptions are prepaid monthly and do not auto-renew.',
      'A written admin-approved pilot starts only after the merchant accepts and OnlineBar activates the offer.',
      'Any onboarding fee, monthly price, discount, and post-trial terms are shown in the written pilot offer before acceptance.'
    ]
  }, { headers: { 'Cache-Control': 'public, max-age=60, stale-while-revalidate=300' } });
}
