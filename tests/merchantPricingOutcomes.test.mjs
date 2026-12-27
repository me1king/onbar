import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMerchantPricingOutcomes } from '../lib/merchantPricingOutcomes.mjs';

test('groups exact offer terms and counts accepted merchants and paid invoices', () => {
  const outcomes = buildMerchantPricingOutcomes([
    {
      id: 'enrollment-1',
      plan: 'starter',
      monthly_fee_kes: 1200,
      onboarding_fee_kes: 500,
      monthly_discount_percent: 10,
      trial_days: 35,
      status: 'active',
      merchant_accepted_at: '2025-01-01T00:00:00Z'
    },
    {
      id: 'enrollment-2',
      plan: 'starter',
      monthly_fee_kes: 1200,
      onboarding_fee_kes: 500,
      monthly_discount_percent: 10,
      trial_days: 35,
      status: 'offered',
      merchant_accepted_at: null
    },
    {
      id: 'enrollment-3',
      plan: 'starter',
      monthly_fee_kes: 1400,
      onboarding_fee_kes: 500,
      monthly_discount_percent: 10,
      trial_days: 35,
      status: 'offered',
      merchant_accepted_at: null
    }
  ], [
    { enrollment_id: 'enrollment-1', amount_kes: 500 },
    { enrollment_id: 'enrollment-1', amount_kes: 1200 },
    { enrollment_id: 'enrollment-2', amount_kes: 500 }
  ]);

  assert.equal(outcomes.length, 2);
  assert.deepEqual(outcomes[0], {
    plan: 'starter',
    monthlyFeeKes: 1200,
    onboardingFeeKes: 500,
    monthlyDiscountPercent: 10,
    trialDays: 35,
    offerCount: 2,
    acceptedCount: 1,
    statuses: { active: 1, offered: 1 },
    paidInvoiceCount: 3,
    paidRevenueKes: 2200,
    paidEnrollmentCount: 2
  });
  assert.equal(outcomes[1].monthlyFeeKes, 1400);
  assert.equal(outcomes[1].offerCount, 1);
});

test('does not attribute paid invoices outside the selected application cohort', () => {
  const outcomes = buildMerchantPricingOutcomes([
    {
      id: 'in-cohort',
      plan: 'growth',
      monthly_fee_kes: 2400,
      onboarding_fee_kes: 0,
      monthly_discount_percent: 0,
      trial_days: 35,
      status: 'approved',
      merchant_accepted_at: null
    }
  ], [
    { enrollment_id: 'other-application', amount_kes: 1000 }
  ]);

  assert.equal(outcomes[0].paidEnrollmentCount, 0);
  assert.equal(outcomes[0].paidInvoiceCount, 0);
  assert.equal(outcomes[0].paidRevenueKes, 0);
});
