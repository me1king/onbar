import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeSplitPaymentJourney } from '../lib/splitPaymentJourney.mjs';

function event(event_name, anonymous_id, sessionId) {
  return {
    event_name,
    anonymous_id,
    payload: { split_payment_session_id: sessionId }
  };
}

test('split payment funnel counts distinct browsers per link and preserves share attempts', () => {
  const result = summarizeSplitPaymentJourney([
    event('SPLIT_PAYMENT_LINK_OPENED', 'browser-a', 'session-a'),
    event('SPLIT_PAYMENT_LINK_OPENED', 'browser-a', 'session-a'),
    event('SPLIT_PAYMENT_LINK_OPENED', 'browser-b', 'session-a'),
    event('SPLIT_PAYMENT_LINK_SHARED', 'browser-a', 'session-a'),
    event('SPLIT_PAYMENT_LINK_SHARED', 'browser-a', 'session-a'),
    event('SPLIT_PAYMENT_ATTEMPTED', 'browser-a', 'session-a'),
    event('SPLIT_PAYMENT_ATTEMPT_FAILED', 'browser-a', 'session-a'),
    event('SPLIT_PAYMENT_PRODUCT_BROWSED', 'browser-b', 'session-a'),
    event('SPLIT_PAYMENT_CATEGORY_BROWSED', 'browser-b', 'session-a')
  ]);

  assert.deepEqual(result.metrics, {
    linkOpens: 2,
    linkShares: 2,
    paymentAttemptVisitors: 1,
    paymentAttemptEvents: 1,
    openersWithoutAttempt: 1,
    openToAttemptRate: 50,
    productBrowsingVisitors: 1,
    productBrowseRate: 50,
    failedStartEvents: 1
  });
  assert.deepEqual(result.bySession['session-a'], {
    linkOpens: 2,
    shareActions: 2,
    attemptedVisitors: 1,
    productBrowsers: 1,
    failedStarts: 1
  });
});

test('split payment funnel keeps the same browser separate across links and ignores unrelated events', () => {
  const result = summarizeSplitPaymentJourney([
    event('SPLIT_PAYMENT_LINK_OPENED', 'browser-a', 'session-a'),
    event('SPLIT_PAYMENT_LINK_OPENED', 'browser-a', 'session-b'),
    event('PRODUCT_VIEW', 'browser-a', 'session-a'),
    { event_name: 'SPLIT_PAYMENT_LINK_OPENED', anonymous_id: 'browser-b', payload: {} }
  ]);

  assert.equal(result.metrics.linkOpens, 2);
  assert.equal(result.metrics.productBrowsingVisitors, 0);
  assert.equal(result.metrics.openersWithoutAttempt, 2);
  assert.deepEqual(Object.keys(result.bySession).sort(), ['session-a', 'session-b']);
});
