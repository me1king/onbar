import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMerchantRevenueForecast } from '../lib/merchantRevenueForecast.mjs';

const planPrices = { starter: 2500, growth: 5500, multi_location: 12000 };

test('MRR forecast combines current subscribers and monthly plan cohorts', () => {
  const rows = buildMerchantRevenueForecast({
    currentMrrKes: 10000,
    currentMerchantCount: 2,
    newMerchantsPerMonth: { starter: 1, growth: 1, multi_location: 0 },
    churnRatePercent: 0,
    planPrices,
    months: 2
  });
  assert.deepEqual(rows.map(row => row.totalMrrKes), [18000, 26000]);
  assert.deepEqual(rows.map(row => row.expectedActiveMerchants), [4, 6]);
});

test('MRR forecast applies monthly churn to existing and earlier cohorts', () => {
  const rows = buildMerchantRevenueForecast({
    currentMrrKes: 10000,
    currentMerchantCount: 2,
    newMerchantsPerMonth: { starter: 1 },
    churnRatePercent: 10,
    planPrices,
    months: 2
  });
  assert.equal(rows[0].totalMrrKes, 11500);
  assert.equal(rows[1].totalMrrKes, 12850);
  assert.equal(rows[1].expectedActiveMerchants, 4);
});

test('MRR forecast rejects invalid business assumptions', () => {
  assert.throws(() => buildMerchantRevenueForecast({
    currentMrrKes: -1,
    currentMerchantCount: 0,
    newMerchantsPerMonth: {},
    churnRatePercent: 0,
    planPrices
  }), RangeError);
});
