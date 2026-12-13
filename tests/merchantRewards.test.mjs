import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateMerchantPoints,
  validateManualAwardInput,
  validateMerchantProgramInput,
  validateMerchantRewardInput
} from '../lib/merchantRewards.mjs';

const customerUserId = '95e13d8f-2782-461d-b814-a4f3f7296c58';

test('merchant program rules require an explicit opt-in and a bounded earn rate', () => {
  assert.equal(validateMerchantProgramInput({ enabled: false, pointsPer100Ksh: 25 }).ok, true);
  assert.equal(validateMerchantProgramInput({ enabled: true, pointsPer100Ksh: 0 }).ok, false);
  assert.equal(validateMerchantProgramInput({ enabled: 'true', pointsPer100Ksh: 25 }).ok, false);
});

test('reward definitions reject unsafe point costs and normalize user text', () => {
  assert.deepEqual(validateMerchantRewardInput({
    name: '  Free coffee  ',
    description: '  One small coffee  ',
    pointsCost: '250',
    costKsh: '65'
  }), {
    ok: true,
    value: { name: 'Free coffee', description: 'One small coffee', pointsCost: 250, costKsh: 65 }
  });
  assert.equal(validateMerchantRewardInput({ name: 'X', pointsCost: 5 }).ok, false);
  assert.equal(validateMerchantRewardInput({ name: 'Gift', pointsCost: 0 }).ok, false);
});

test('manual awards require a customer, source reference, eligible amount, and audit note', () => {
  const input = {
    customerUserId,
    sourceReference: ' receipt-42 ',
    purchaseAmountKsh: '1250',
    note: 'Verified completed sale'
  };
  assert.deepEqual(validateManualAwardInput(input), {
    ok: true,
    value: {
      customerUserId,
      sourceReference: 'RECEIPT-42',
      purchaseAmountKsh: 1250,
      note: 'Verified completed sale'
    }
  });
  assert.equal(validateManualAwardInput({ ...input, sourceReference: '  ' }).ok, false);
  assert.equal(validateManualAwardInput({ ...input, customerUserId: 'not-a-uuid' }).ok, false);
  assert.equal(validateManualAwardInput({ ...input, note: 'x' }).ok, false);
});

test('earn calculation uses the configured per-KSh-100 rate and rounds down', () => {
  assert.equal(calculateMerchantPoints(199, 25), 49);
  assert.equal(calculateMerchantPoints(100, 25), 25);
  assert.equal(calculateMerchantPoints(-1, 25), 0);
});
