import assert from 'node:assert/strict';
import test from 'node:test';
import { canViewCustomerOffer, platformUpdateDate, visibleUpdateAudiences } from '../lib/platformUpdates.mjs';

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

test('feature releases use their selected release date instead of the later publish timestamp', () => {
  assert.equal(platformUpdateDate({
    content_type: 'feature',
    starts_at: '2026-06-15T12:00:00.000Z',
    created_at: '2026-12-12T12:00:00.000Z'
  }), '2026-06-15T12:00:00.000Z');
  assert.equal(platformUpdateDate({
    content_type: 'update',
    starts_at: '2026-06-15T12:00:00.000Z',
    created_at: '2026-12-12T12:00:00.000Z'
  }), '2026-12-12T12:00:00.000Z');
});
