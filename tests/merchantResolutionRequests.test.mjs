import test from 'node:test';
import assert from 'node:assert/strict';
import {
  describeMerchantResolutionRequest,
  validateMerchantResolutionRequest
} from '../lib/merchantResolutionRequests.mjs';

const request = {
  category: 'missing_item',
  requestedResolution: 'replacement',
  orderId: 23,
  orderItemId: 4,
  replacementProductId: 11,
  batchId: null
};

test('resolution requests require an eligible linked order item and a replacement selection', () => {
  assert.equal(validateMerchantResolutionRequest(request), null);
  assert.match(validateMerchantResolutionRequest({ ...request, requestedResolution: '', replacementProductId: null }), /resolution type/);
  assert.match(validateMerchantResolutionRequest({ ...request, category: 'delivery' }), /missing or wrong item/);
  assert.match(validateMerchantResolutionRequest({ ...request, orderItemId: null }), /missing or wrong item/);
  assert.match(validateMerchantResolutionRequest({ ...request, replacementProductId: null }), /in-stock replacement/);
});

test('refund requests do not imply that a refund was issued or reserve replacement stock', () => {
  const refund = validateMerchantResolutionRequest({ ...request, requestedResolution: 'refund', replacementProductId: null });
  assert.equal(refund, null);
  const note = describeMerchantResolutionRequest({
    itemId: 4,
    resolution: 'refund',
    replacementProductId: null,
    replacementName: ''
  });
  assert.match(note, /no refund has been issued/);
});

test('replacement notes explicitly state stock is checked but not reserved', () => {
  const note = describeMerchantResolutionRequest({
    itemId: 4,
    resolution: 'replacement',
    replacementProductId: 11,
    replacementName: 'Sample product'
  });
  assert.match(note, /stock checked when submitted, not reserved/);
});
