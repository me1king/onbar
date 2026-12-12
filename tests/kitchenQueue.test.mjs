import assert from 'node:assert/strict';
import test from 'node:test';
import { planKitchenStageAdvance } from '../lib/kitchenQueue.mjs';

test('uppercase PREPARING items can advance to PACKED', () => {
  const result = planKitchenStageAdvance([
    { id: 1, status: 'PREPARING' },
    { id: 2, status: 'Preparing' }
  ], 'PACKED');

  assert.equal(result.ok, true);
  assert.deepEqual(result.itemIds, [1, 2]);
  assert.ok(result.allowedPreviousStatuses.includes('PREPARING'));
});

test('already advanced food items are skipped while remaining items advance', () => {
  const result = planKitchenStageAdvance([
    { id: 1, status: 'PACKED' },
    { id: 2, status: 'PREPARING' }
  ], 'PACKED');

  assert.equal(result.ok, true);
  assert.deepEqual(result.itemIds, [2]);
});

test('items in an unexpected stage are not advanced', () => {
  const result = planKitchenStageAdvance([
    { id: 1, status: 'DELIVERED' }
  ], 'PACKED');

  assert.equal(result.ok, false);
  assert.match(result.reason, /already moved/);
});
