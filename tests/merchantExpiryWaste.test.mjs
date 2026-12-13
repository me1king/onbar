import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMerchantExpiryLots,
  calculateCostSafeMarkdown,
  calculateSuggestedPrice,
  getExpiryStatus
} from '../lib/merchantExpiryWaste.mjs';

test('expiry dashboard uses movement ledger quantities and separates expired stock', () => {
  const rows = buildMerchantExpiryLots({
    today: '2026-12-12',
    windowEnd: '2027-01-11',
    batches: [
      { id: 'expired', application_id: 'a', product_id: 1, lot_code: 'old', expiry_at: '2026-12-01' },
      { id: 'today', application_id: 'a', product_id: 1, lot_code: 'today', expiry_at: '2026-12-12' },
      { id: 'soon', application_id: 'a', product_id: 2, lot_code: 'soon', expiry_at: '2027-01-02' },
      { id: 'empty', application_id: 'a', product_id: 2, lot_code: 'empty', expiry_at: '2026-12-20' },
      { id: 'later', application_id: 'a', product_id: 2, lot_code: 'later', expiry_at: '2027-02-01' }
    ],
    movements: [
      { batch_id: 'expired', quantity_delta: 8 },
      { batch_id: 'expired', quantity_delta: -3 },
      { batch_id: 'today', quantity_delta: 2 },
      { batch_id: 'soon', quantity_delta: 4 },
      { batch_id: 'empty', quantity_delta: 2 },
      { batch_id: 'empty', quantity_delta: -2 }
    ],
    holds: [{ batch_id: 'soon', released_at: null }],
    products: [{ id: 1, name: 'Soda' }, { id: 2, name: 'Juice' }],
    stockSummaries: [{ application_id: 'a', product_id: 1, available_quantity: 7 }]
  });

  assert.deepEqual(rows.map(row => row.id), ['expired', 'today', 'soon']);
  assert.equal(rows[0].expiry_status, 'expired');
  assert.equal(rows[0].on_hand_quantity, 5);
  assert.equal(rows[1].expiry_status, 'expires_today');
  assert.equal(rows[2].on_hand_quantity, 4);
  assert.equal(rows[2].available_quantity, 0);
  assert.equal(rows[2].on_hold, true);
  assert.equal(rows[0].product_available_quantity, 7);
});

test('markdown suggestions are advisory calculations and reject invalid discounts', () => {
  assert.equal(calculateSuggestedPrice('1199.99', 15), 1019.99);
  assert.equal(calculateSuggestedPrice(500, 90), 50);
  assert.equal(calculateSuggestedPrice(500, 100), null);
  assert.equal(calculateSuggestedPrice(0, 10), null);
});

test('markdown suggestions preserve the recorded product cost floor', () => {
  assert.deepEqual(calculateCostSafeMarkdown(100, 70, 10), {
    suggestedPrice: 90,
    markdownPercent: 10,
    maximumMarkdownPercent: 30
  });
  assert.deepEqual(calculateCostSafeMarkdown(100, 95, 10), {
    suggestedPrice: 95,
    markdownPercent: 5,
    maximumMarkdownPercent: 5
  });
  assert.equal(calculateCostSafeMarkdown(100, 100, 10), null);
  assert.equal(calculateCostSafeMarkdown(100, null, 10), null);
  assert.equal(calculateCostSafeMarkdown(100, 30, 0), null);
});

test('expiry date is current through its calendar day', () => {
  assert.equal(getExpiryStatus('2026-12-11', '2026-12-12'), 'expired');
  assert.equal(getExpiryStatus('2026-12-12', '2026-12-12'), 'expires_today');
  assert.equal(getExpiryStatus('2026-12-13', '2026-12-12'), 'approaching');
});
