import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateTagTreatDiscount } from '../lib/tagTreatRules.mjs';

const pilotRules = {
  minimum_order_ksh: 1500,
  reward_percent: 5,
  reward_cap_ksh: 200
};

test('Tag & Treat gives 5 percent off only above the eligible minimum and caps at KES 200', () => {
  assert.equal(calculateTagTreatDiscount(1499, pilotRules), 0);
  assert.equal(calculateTagTreatDiscount(1500, pilotRules), 75);
  assert.equal(calculateTagTreatDiscount(1501, pilotRules), 75);
  assert.equal(calculateTagTreatDiscount(2500, pilotRules), 125);
  assert.equal(calculateTagTreatDiscount(6000, pilotRules), 200);
});

test('Tag & Treat discount rejects invalid amounts and malformed rules', () => {
  assert.equal(calculateTagTreatDiscount(1500.5, pilotRules), 0);
  assert.equal(calculateTagTreatDiscount(-1, pilotRules), 0);
  assert.equal(calculateTagTreatDiscount(2000, { ...pilotRules, reward_percent: 101 }), 0);
});
