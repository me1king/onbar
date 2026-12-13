import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeMerchantOrderReconciliation } from '../lib/merchantReconciliation.mjs';

const order = {
  id: 41,
  status: 'delivered',
  payment_method: 'M-Pesa',
  total_price: '1500.00',
  payment_verified_at: '2026-12-10T12:00:00Z'
};

test('reconciliation keeps order payment separate from merchant-attributed item value', () => {
  const [result] = summarizeMerchantOrderReconciliation({
    events: [{ order_id: 41, occurred_at: '2026-12-10T13:00:00Z' }],
    orders: [order],
    items: [{ order_id: 41, merchant_quantity: 2, unit_price: 400 }]
  });

  assert.equal(result.orderTotalKsh, 1500);
  assert.equal(result.merchantItemValueKsh, 800);
  assert.equal(result.paymentState, 'verified');
  assert.equal(result.feeState, 'not_recorded');
  assert.equal(result.refundState, 'not_recorded');
  assert.equal(result.payoutState, 'not_recorded');
});

test('paid-looking order without payment verification is not called verified', () => {
  const [result] = summarizeMerchantOrderReconciliation({
    events: [{ order_id: 41, occurred_at: '2026-12-10T13:00:00Z' }],
    orders: [{ ...order, payment_verified_at: null }]
  });

  assert.equal(result.paymentState, 'verification_missing');
  assert.equal(result.traceState, 'missing');
});

test('COD collection without recorded verification needs review', () => {
  const [result] = summarizeMerchantOrderReconciliation({
    events: [{ order_id: 41, occurred_at: '2026-12-10T13:00:00Z' }],
    orders: [{ ...order, payment_method: 'COD', payment_verified_at: null, status: 'delivered' }]
  });

  assert.equal(result.paymentState, 'collection_unverified');
});

test('order-level refund evidence and unavailable ledgers remain explicit', () => {
  const [recorded, unavailable] = summarizeMerchantOrderReconciliation({
    events: [
      { order_id: 41, occurred_at: '2026-12-10T13:00:00Z' },
      { order_id: 42, occurred_at: '2026-12-09T13:00:00Z' }
    ],
    orders: [order, { ...order, id: 42 }],
    refunds: [{ order_id: 41, amount: '100.00' }],
    feesAvailable: false
  });

  assert.equal(recorded.refundState, 'recorded');
  assert.equal(recorded.refundAmountKsh, 100);
  assert.equal(recorded.feeState, 'unavailable');
  assert.equal(unavailable.refundState, 'not_recorded');
  assert.equal(unavailable.feeState, 'unavailable');
  assert.equal(recorded.payoutState, 'not_recorded');
});
