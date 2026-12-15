import assert from 'node:assert/strict';
import test from 'node:test';
import {
  parseBusinessControlDecision,
  parseBusinessControlRequest,
  parseBusinessStockTransfer
} from '../lib/merchantBusinessControls.mjs';

const source = 'd9428888-122b-4bb1-bcbc-705206cb10f5';
const destination = '54e772b4-7503-4fdb-862a-44af85b6a9c1';

test('stock transfer validation rejects same-branch, fractional, and excessive transfers', () => {
  assert.deepEqual(parseBusinessStockTransfer({
    sourceApplicationId: source, destinationApplicationId: destination, productId: 12, quantity: 3
  }), { sourceApplicationId: source, destinationApplicationId: destination, productId: 12, quantity: 3 });
  assert.equal(parseBusinessStockTransfer({
    sourceApplicationId: source, destinationApplicationId: source, productId: 12, quantity: 3
  }), null);
  assert.equal(parseBusinessStockTransfer({
    sourceApplicationId: source, destinationApplicationId: destination, productId: 12, quantity: 0.5
  }), null);
  assert.equal(parseBusinessStockTransfer({
    sourceApplicationId: source, destinationApplicationId: destination, productId: 12, quantity: 1_000_001
  }), null);
});

test('shared control proposals validate money and whole-unit stock targets', () => {
  assert.deepEqual(parseBusinessControlRequest({ controlType: 'shared_price', productId: 9, value: 250.5 }), {
    controlType: 'shared_price', productId: 9, value: 250.5
  });
  assert.equal(parseBusinessControlRequest({ controlType: 'shared_price', productId: 9, value: 2.001 }), null);
  assert.deepEqual(parseBusinessControlRequest({ controlType: 'stock_target', productId: 9, value: 2 }), {
    controlType: 'stock_target', productId: 9, value: 2
  });
  assert.equal(parseBusinessControlRequest({ controlType: 'stock_target', productId: 9, value: 2.5 }), null);
  assert.equal(parseBusinessControlRequest({ controlType: 'stock_target', productId: 9, value: 1_000_001 }), null);
});

test('approval decisions require a valid request id and explicit approve or reject', () => {
  assert.deepEqual(parseBusinessControlDecision({
    requestId: source, decision: 'approve'
  }), { requestId: source, decision: 'approve' });
  assert.equal(parseBusinessControlDecision({ requestId: source, decision: 'apply' }), null);
  assert.equal(parseBusinessControlDecision({ requestId: 'not-a-uuid', decision: 'reject' }), null);
});
