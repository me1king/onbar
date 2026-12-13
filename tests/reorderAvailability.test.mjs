import test from 'node:test';
import assert from 'node:assert/strict';
import { getUnavailableReorderItems } from '../lib/reorderAvailability.mjs';

const catalog = [
  {
    id: 1,
    name: 'Tusker',
    status: 'Live',
    hide_product: false,
    is_available_now: true,
    is_bite: false,
    is_snack: false,
    stock: 5,
    variant_stock: { Standard: 5, Large: 1 }
  }
];

test('reorder eligibility aggregates duplicate lines for the same variant', () => {
  const unavailable = getUnavailableReorderItems([
    { product_id: 1, product_name_snapshot: 'Old name', quantity: 3, size: 'Standard' },
    { product_id: 1, product_name_snapshot: 'Old name', quantity: 3, size: 'Standard' }
  ], catalog);

  assert.deepEqual(unavailable, ['Tusker']);
});

test('reorder eligibility rejects hidden, unpublished, and unavailable food items', () => {
  const unavailable = getUnavailableReorderItems([
    { product_id: 1, product_name_snapshot: 'Old name', quantity: 1, size: 'Large' }
  ], [{ ...catalog[0], hide_product: true }]);
  const unavailableFood = getUnavailableReorderItems([
    { product_id: 1, product_name_snapshot: 'Old name', quantity: 1, size: 'Standard' }
  ], [{ ...catalog[0], is_bite: true, is_available_now: false }]);
  const unpublished = getUnavailableReorderItems([
    { product_id: 1, product_name_snapshot: 'Old name', quantity: 1, size: 'Standard' }
  ], [{ ...catalog[0], status: 'Draft' }]);

  assert.deepEqual(unavailable, ['Tusker']);
  assert.deepEqual(unavailableFood, ['Tusker']);
  assert.deepEqual(unpublished, ['Tusker']);
});

test('reorder eligibility allows current available lines at their selected variant', () => {
  const unavailable = getUnavailableReorderItems([
    { product_id: 1, product_name_snapshot: 'Old name', quantity: 1, size: 'Large' }
  ], catalog);

  assert.deepEqual(unavailable, []);
});
