import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeSplitPaymentJourney } from '../lib/splitPaymentJourney.mjs';

function event(event_name, anonymous_id, sessionId, extra = {}) {
  return {
    event_name,
    anonymous_id,
    payload: { split_payment_session_id: sessionId, ...extra }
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
    failedStarts: 1,
    invites: []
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
  assert.deepEqual(result.bySession['session-a'].invites, []);
});

test('split payment journeys separate visits and browsed pages by recipient invite', () => {
  const firstInvite = '5e842b82-42d2-4c54-8815-bf4a8e422d11';
  const secondInvite = '9a6f1c53-1b27-4b88-ae9a-56fb9343c102';
  const result = summarizeSplitPaymentJourney([
    event('SPLIT_PAYMENT_INVITE_CREATED', 'sender', 'session-a', {
      split_payment_invite_id: firstInvite,
      recipient_label: 'Sam'
    }),
    event('SPLIT_PAYMENT_LINK_SHARED', 'sender', 'session-a', {
      split_payment_invite_id: firstInvite
    }),
    event('SPLIT_PAYMENT_LINK_OPENED', 'browser-a', 'session-a', {
      split_payment_invite_id: firstInvite
    }),
    event('SPLIT_PAYMENT_PAGE_VIEWED', 'browser-a', 'session-a', {
      split_payment_invite_id: firstInvite,
      page_path: '/shop'
    }),
    event('SPLIT_PAYMENT_PRODUCT_BROWSED', 'browser-a', 'session-a', {
      split_payment_invite_id: firstInvite
    }),
    event('SPLIT_PAYMENT_ATTEMPTED', 'browser-a', 'session-a', {
      split_payment_invite_id: firstInvite
    }),
    event('SPLIT_PAYMENT_LINK_OPENED', 'browser-b', 'session-a', {
      split_payment_invite_id: secondInvite
    }),
    event('SPLIT_PAYMENT_PAGE_VIEWED', 'browser-b', 'session-a', {
      split_payment_invite_id: secondInvite,
      page_path: '/shop/category/beer'
    })
  ]);

  assert.deepEqual(result.bySession['session-a'].invites, [
    {
      inviteId: firstInvite,
      recipientLabel: 'Sam',
      linkOpens: 1,
      shareActions: 1,
      attemptedVisitors: 1,
      productBrowsers: 1,
      failedStarts: 0,
      pagesViewed: ['/shop']
    },
    {
      inviteId: secondInvite,
      recipientLabel: '',
      linkOpens: 1,
      shareActions: 0,
      attemptedVisitors: 0,
      productBrowsers: 0,
      failedStarts: 0,
      pagesViewed: ['/shop/category/beer']
    }
  ]);
});

test('split payment invite report ignores invalid IDs and personal contact labels', () => {
  const result = summarizeSplitPaymentJourney([
    event('SPLIT_PAYMENT_INVITE_CREATED', 'sender', 'session-a', {
      split_payment_invite_id: 'not-a-uuid',
      recipient_label: 'person@example.com'
    }),
    event('SPLIT_PAYMENT_LINK_OPENED', 'browser-a', 'session-a', {
      split_payment_invite_id: 'not-a-uuid'
    })
  ]);

  assert.deepEqual(result.bySession['session-a'].invites, []);
});
