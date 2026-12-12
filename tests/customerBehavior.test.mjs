import test from 'node:test';
import assert from 'node:assert/strict';
import {
  summarizeConsentedFunnel,
  summarizeCustomerBehavior
} from '../lib/customerBehavior.mjs';

const now = new Date('2026-12-12T00:00:00.000Z');

function order(id, userId, createdAt, totalPrice, extra = {}) {
  return {
    id,
    user_id: userId,
    customer_phone: null,
    created_at: createdAt,
    total_price: totalPrice,
    status: 'delivered',
    order_items: [],
    ...extra
  };
}

test('RFM segments count only completed customer orders and honor consented outreach', () => {
  const rows = [
    order(1, 'champion', '2026-11-20T00:00:00Z', 100),
    order(2, 'champion', '2026-11-25T00:00:00Z', 200),
    order(3, 'champion', '2026-12-10T00:00:00Z', 300),
    order(4, 'new-customer', '2026-12-10T00:00:00Z', 500),
    order(6, 'older-customer', '2026-10-01T00:00:00Z', 50),
    order(7, 'lapsed-customer', '2026-07-01T00:00:00Z', 50),
    order(5, 'failed-customer', '2026-12-11T00:00:00Z', 900, { status: 'payment_failed' })
  ];

  const result = summarizeCustomerBehavior(rows, {
    now,
    consentedMarketingUserIds: new Set(['champion']),
    consentedPersonalizationUserIds: new Set(['champion'])
  });

  assert.equal(result.customerCount, 4);
  assert.equal(result.segments.find(segment => segment.key === 'champions')?.customers, 1);
  assert.equal(result.segments.find(segment => segment.key === 'champions')?.optedInInAppMarketing, 1);
  assert.equal(result.segments.find(segment => segment.key === 'potential')?.customers, 1);
});

test('purchase preferences are withheld unless at least three customers contributed', () => {
  const rows = [
    order(1, 'a', '2026-12-01T00:00:00Z', 100, {
      order_items: [{ quantity: 1, products: { name: 'Popular product', category: 'Wine' } }]
    }),
    order(2, 'b', '2026-12-02T00:00:00Z', 100, {
      order_items: [{ quantity: 2, products: { name: 'Popular product', category: 'Wine' } }]
    }),
    order(3, 'c', '2026-12-03T00:00:00Z', 100, {
      order_items: [{ quantity: 1, products: { name: 'Popular product', category: 'Wine' } }]
    }),
    order(4, 'd', '2026-12-04T00:00:00Z', 100, {
      order_items: [{ quantity: 1, products: { name: 'Rare product', category: 'Spirits' } }]
    })
  ];

  const result = summarizeCustomerBehavior(rows, { now });

  assert.deepEqual(result.topProducts, [{ name: 'Popular product', units: 4, customers: 3 }]);
  assert.deepEqual(result.topCategories, [{ name: 'Wine', units: 4, customers: 3 }]);
});

test('retention cohorts report only mature first-observed cohorts with at least three customers', () => {
  const rows = [
    order(1, 'a', '2026-10-01T00:00:00Z', 100),
    order(2, 'a', '2026-10-15T00:00:00Z', 100),
    order(3, 'b', '2026-10-05T00:00:00Z', 100),
    order(4, 'c', '2026-10-20T00:00:00Z', 100)
  ];

  const result = summarizeCustomerBehavior(rows, { now });

  assert.deepEqual(result.cohorts, [{
    month: '2026-10',
    customers: 3,
    repeatWithin30Days: 1,
    repeatRateWithin30Days: 33.3
  }]);
});

test('consented funnel aggregates visitor sessions only and hides non-consented identifiers', () => {
  const sessions = ['consented-1', 'consented-2', 'consented-without-page-view'];
  const events = [
    { session_id: 'consented-1', event_name: 'PAGE_VIEW' },
    { session_id: 'consented-1', event_name: 'PRODUCT_VIEW' },
    { session_id: 'consented-1', event_name: 'ADD_TO_CART' },
    { session_id: 'consented-2', event_name: 'PAGE_VIEW' },
    { session_id: 'consented-without-page-view', event_name: 'PRODUCT_VIEW' },
    { session_id: 'not-consented', event_name: 'CHECKOUT_START' }
  ];

  const result = summarizeConsentedFunnel(sessions, events, [
    order(1, 'customer', '2026-12-01T00:00:00Z', 100, { session_id: 'consented-1' }),
    order(2, 'other', '2026-12-01T00:00:00Z', 100, { session_id: 'not-consented' })
  ]);

  assert.equal(result.visitorSessions, 2);
  assert.equal(result.productViewSessions, 1);
  assert.equal(result.cartSessions, 1);
  assert.equal(result.checkoutSessions, 0);
  assert.equal(result.purchaseSessions, 1);
  assert.equal(result.purchaseRate, 50);
  assert.equal('sessionIds' in result, false);
});
