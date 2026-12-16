import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeMerchantPayoutDestination } from '../lib/merchantPayoutDestination.mjs';

test('merchant M-Pesa payout details require a Kenyan wallet and named recipient', () => {
  const result = normalizeMerchantPayoutDestination({
    method: 'mpesa',
    payeeName: '  Amina   Wanjiku ',
    mpesaPhone: '+254712345678'
  });
  assert.deepEqual(result, {
    ok: true,
    details: {
      method: 'mpesa',
      payeeName: 'Amina Wanjiku',
      mpesaPhone: '+254712345678'
    }
  });
  assert.equal(normalizeMerchantPayoutDestination({
    method: 'mpesa',
    payeeName: 'Amina',
    mpesaPhone: '0712345678'
  }).ok, false);
});

test('merchant bank payout details require bank, recipient, and a valid account identifier', () => {
  const result = normalizeMerchantPayoutDestination({
    method: 'bank',
    payeeName: 'Amina Wanjiku',
    bankName: '  Example   Bank ',
    branchName: 'Nairobi',
    accountNumber: '1234-5678 9012'
  });
  assert.deepEqual(result, {
    ok: true,
    details: {
      method: 'bank',
      payeeName: 'Amina Wanjiku',
      bankName: 'Example Bank',
      branchName: 'Nairobi',
      accountNumber: '123456789012'
    }
  });
  assert.equal(normalizeMerchantPayoutDestination({
    method: 'bank',
    payeeName: 'Amina Wanjiku',
    bankName: 'Example Bank',
    branchName: '',
    accountNumber: '12 34'
  }).ok, false);
});

test('merchant payout details reject malformed payloads and unsupported methods', () => {
  assert.equal(normalizeMerchantPayoutDestination(null).ok, false);
  assert.equal(normalizeMerchantPayoutDestination({
    method: 'crypto',
    payeeName: 'Amina Wanjiku'
  }).ok, false);
  assert.equal(normalizeMerchantPayoutDestination({
    method: 'mpesa',
    payeeName: 'A',
    mpesaPhone: '+254712345678'
  }).ok, false);
});
