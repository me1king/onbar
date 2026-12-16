import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateMerchantSettlement } from '../lib/merchantSettlement.mjs';

test('merchant settlement calculates net from sales, deductions and signed adjustments', () => {
  assert.deepEqual(calculateMerchantSettlement({
    grossSalesKsh: 12500,
    commissionKsh: 500,
    allocatedRefundsKsh: 250,
    allocatedGatewayFeesKsh: 75.5,
    adjustmentKsh: -25
  }), {
    ok: true,
    grossSalesKsh: 12500,
    commissionKsh: 500,
    allocatedRefundsKsh: 250,
    allocatedGatewayFeesKsh: 75.5,
    adjustmentKsh: -25,
    netAmountKsh: 11649.5
  });
});

test('merchant settlement rejects invalid, over-precision and non-positive amounts', () => {
  const valid = {
    grossSalesKsh: 1000,
    commissionKsh: 0,
    allocatedRefundsKsh: 0,
    allocatedGatewayFeesKsh: 0,
    adjustmentKsh: 0
  };
  assert.equal(calculateMerchantSettlement(null).ok, false);
  assert.equal(calculateMerchantSettlement({ ...valid, commissionKsh: 1.001 }).ok, false);
  assert.equal(calculateMerchantSettlement({ ...valid, commissionKsh: 1000 }).ok, false);
  assert.equal(calculateMerchantSettlement({ ...valid, adjustmentKsh: -1001 }).ok, false);
});
