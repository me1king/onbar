import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyPayHeroPaymentStatus,
  isAcceptedPayHeroPrompt,
  isVerifiedMerchantSubscriptionPayment,
  isTerminalDarajaResult,
  isVerifiedPayHeroPayment
} from '../lib/paymentReconciliation.mjs';

const validPayment = {
  success: true,
  status: 'SUCCESS',
  reference: 'payhero-123',
  expectedReference: 'payhero-123',
  checkoutRequestId: 'checkout-123',
  expectedCheckoutRequestId: 'checkout-123',
  externalReference: 'OB-123',
  expectedExternalReference: 'OB-123',
  amount: '1250',
  expectedAmountKsh: 1250,
  currency: 'KES'
};

test('PayHero status classification only marks known terminal states', () => {
  assert.equal(classifyPayHeroPaymentStatus('QUEUED'), 'pending');
  assert.equal(classifyPayHeroPaymentStatus('PENDING'), 'pending');
  assert.equal(classifyPayHeroPaymentStatus('queued'), 'pending');
  assert.equal(classifyPayHeroPaymentStatus('Pending'), 'pending');
  assert.equal(classifyPayHeroPaymentStatus('FAILED'), 'failed');
  assert.equal(classifyPayHeroPaymentStatus('SUCCESS'), 'success');
  assert.equal(classifyPayHeroPaymentStatus('CANCELLED'), 'review');
  assert.equal(classifyPayHeroPaymentStatus(undefined), 'review');
});

test('accepts a confirmed PayHero prompt even if the customer completed it before the API response', () => {
  for (const status of ['QUEUED', 'PENDING', 'SUCCESS', 'success']) {
    assert.equal(isAcceptedPayHeroPrompt({
      success: true,
      status,
      reference: 'payhero-123',
      checkoutRequestId: 'checkout-123'
    }), true);
  }
  assert.equal(isAcceptedPayHeroPrompt({
    success: true,
    status: 'FAILED',
    reference: 'payhero-123',
    checkoutRequestId: 'checkout-123'
  }), false);
  assert.equal(isAcceptedPayHeroPrompt({
    success: true,
    status: 'SUCCESS',
    reference: '',
    checkoutRequestId: 'checkout-123'
  }), false);
  assert.equal(isAcceptedPayHeroPrompt({
    success: true,
    status: 'SUCCESS',
    reference: 'payhero-123',
    checkoutRequestId: ''
  }), false);
  assert.equal(isAcceptedPayHeroPrompt({
    success: false,
    status: 'QUEUED',
    reference: 'payhero-123',
    checkoutRequestId: 'checkout-123'
  }), false);
});

test('PayHero reconciliation requires matching references, amount, and currency', () => {
  assert.equal(isVerifiedPayHeroPayment(validPayment), true);
  assert.equal(isVerifiedPayHeroPayment({ ...validPayment, externalReference: 'OB-other' }), false);
  assert.equal(isVerifiedPayHeroPayment({ ...validPayment, checkoutRequestId: 'other' }), false);
  assert.equal(isVerifiedPayHeroPayment({ ...validPayment, amount: 1251 }), false);
  assert.equal(isVerifiedPayHeroPayment({ ...validPayment, currency: 'USD' }), false);
  assert.equal(isVerifiedPayHeroPayment({ ...validPayment, success: false }), false);
});

test('merchant subscription payment needs a matching successful callback and PayHero transaction', () => {
  const input = {
    callbackStatus: true,
    resultCode: 0,
    paymentStatus: 'success',
    callbackAmountKsh: 2500,
    expectedAmountKsh: 2500,
    transaction: {
      success: true,
      status: 'SUCCESS',
      reference: 'payhero-123',
      expectedReference: 'payhero-123',
      checkoutRequestId: 'checkout-123',
      expectedCheckoutRequestId: 'checkout-123',
      externalReference: 'OBP-1',
      expectedExternalReference: 'OBP-1',
      amount: 2500,
      expectedAmountKsh: 2500,
      currency: 'KES'
    }
  };
  assert.equal(isVerifiedMerchantSubscriptionPayment(input), true);
  assert.equal(isVerifiedMerchantSubscriptionPayment({ ...input, callbackAmountKsh: 2501 }), false);
  assert.equal(isVerifiedMerchantSubscriptionPayment({ ...input, resultCode: 1 }), false);
  assert.equal(isVerifiedMerchantSubscriptionPayment({
    ...input,
    transaction: { ...input.transaction, externalReference: 'OBP-other' }
  }), false);
  assert.equal(isVerifiedMerchantSubscriptionPayment({
    ...input,
    transaction: {
      ...input.transaction,
      checkoutRequestId: undefined,
      externalReference: undefined,
      amount: undefined,
      currency: undefined
    }
  }), true);
  assert.equal(isVerifiedMerchantSubscriptionPayment({
    ...input,
    transaction: { ...input.transaction, currency: 'USD' }
  }), false);
  assert.equal(isVerifiedMerchantSubscriptionPayment({
    ...input,
    transaction: { ...input.transaction, amount: 2501 }
  }), false);
  assert.equal(isVerifiedMerchantSubscriptionPayment({
    ...input,
    expectedAmountKsh: 0,
    callbackAmountKsh: 0
  }), false);
});

test('Daraja nonzero result codes are terminal failures', () => {
  assert.equal(isTerminalDarajaResult('0'), false);
  assert.equal(isTerminalDarajaResult(0), false);
  assert.equal(isTerminalDarajaResult('1032'), true);
});
