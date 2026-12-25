import assert from 'node:assert/strict';
import test from 'node:test';
import { summarizePayHeroAttempts } from '../lib/payheroPaymentHealth.mjs';

test('PayHero health counts confirmed, failed, awaiting, and uncertain attempts distinctly', () => {
  assert.deepEqual(summarizePayHeroAttempts([
    { status: 'paid' },
    { status: 'failed' },
    { status: 'queued' },
    { status: 'initializing' },
    { status: 'unknown' },
    { status: 'review' },
    { status: 'unexpected' }
  ]), {
    total: 7,
    paid: 1,
    failed: 1,
    awaiting: 2,
    needsReview: 3
  });
});
