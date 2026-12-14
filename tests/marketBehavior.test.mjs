import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMarketVisitFinish, parseMarketVisitStart } from '../lib/marketBehavior.mjs';

const visit = {
  visitKey: '8b32e326-976e-4e16-a4cf-8ae7140539de',
  productId: '539e5f67-9e03-4ca3-9c4a-204dc695b0bb',
  variantId: 'f5b371ca-9ca4-423d-9497-6d3d8e56a7c7',
  merchantSlug: 'market-shop'
};

test('accepts a valid signed-in product visit payload', () => {
  assert.deepEqual(parseMarketVisitStart({ action: 'start', ...visit }), {
    action: 'start',
    ...visit
  });
});

test('rejects malformed or oversized product visit identifiers', () => {
  assert.equal(parseMarketVisitStart({ action: 'start', ...visit, merchantSlug: '../other-shop' }), null);
  assert.equal(parseMarketVisitStart({ action: 'start', ...visit, productId: 'not-a-uuid' }), null);
});

test('accepts bounded scroll and active-time measurements', () => {
  assert.deepEqual(parseMarketVisitFinish({
    action: 'finish',
    ...visit,
    maxScrollPercent: 100,
    activeTimeMs: 600000
  }), {
    action: 'finish',
    ...visit,
    maxScrollPercent: 100,
    activeTimeMs: 600000
  });
});

test('rejects out-of-range behavior measurements', () => {
  assert.equal(parseMarketVisitFinish({
    action: 'finish',
    ...visit,
    maxScrollPercent: 101,
    activeTimeMs: 1000
  }), null);
  assert.equal(parseMarketVisitFinish({
    action: 'finish',
    ...visit,
    maxScrollPercent: 50,
    activeTimeMs: 600001
  }), null);
});
