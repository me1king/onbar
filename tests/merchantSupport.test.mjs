import test from 'node:test';
import assert from 'node:assert/strict';
import { isMissingMerchantBillingSchema } from '../lib/merchantSupport.mjs';

test('merchant support recognizes missing billing tables and allows standard-priority submission', () => {
  assert.equal(isMissingMerchantBillingSchema({
    code: 'PGRST205',
    message: "Could not find the table 'public.merchant_pilot_enrollments' in the schema cache"
  }), true);
  assert.equal(isMissingMerchantBillingSchema({
    code: '42P01',
    message: 'relation public.merchant_pilot_invoices does not exist'
  }), true);
});

test('merchant support does not treat unrelated plan-access failures as a missing migration', () => {
  assert.equal(isMissingMerchantBillingSchema({
    code: '42501',
    message: 'permission denied'
  }), false);
  assert.equal(isMissingMerchantBillingSchema(new Error('request timeout')), false);
});
