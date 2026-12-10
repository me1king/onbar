import assert from 'node:assert/strict';
import test from 'node:test';
import { canViewCustomerOffer, visibleUpdateAudiences } from '../lib/platformUpdates.mjs';

test('role feed only includes global and that role audience', () => {
  assert.deepEqual(visibleUpdateAudiences('customer'), ['all', 'customer']);
  assert.deepEqual(visibleUpdateAudiences('merchant'), ['all', 'merchant']);
  assert.deepEqual(visibleUpdateAudiences('rider'), ['all', 'rider']);
});

test('customer offers require both marketing and in-app marketing consent', () => {
  assert.equal(canViewCustomerOffer({ marketing: true, in_app_marketing: true }), true);
  assert.equal(canViewCustomerOffer({ marketing: true, in_app_marketing: false }), false);
  assert.equal(canViewCustomerOffer({ marketing: false, in_app_marketing: true }), false);
  assert.equal(canViewCustomerOffer(null), false);
});
