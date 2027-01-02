import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeMerchantDeliveryReliability } from '../lib/merchantDeliveryReliability.mjs';

const now = new Date('2026-04-20T12:00:00.000Z');

test('distinguishes known late deliveries from records without ETA', () => {
  const result = summarizeMerchantDeliveryReliability({
    now,
    orders: [
      {
        id: 1,
        status: 'Delivered',
        delivery_eta_minutes: 20,
        delivery_eta_updated_at: '2026-04-20T10:00:00.000Z',
        delivered_at: '2026-04-20T10:30:00.000Z'
      },
      {
        id: 2,
        status: 'Delivered',
        delivery_eta_minutes: null,
        delivery_eta_updated_at: '2026-04-20T10:00:00.000Z',
        delivered_at: '2026-04-20T10:30:00.000Z'
      }
    ]
  });

  assert.equal(result.lateDeliveries, 1);
  assert.equal(result.trackedEtaCount, 1);
  assert.equal(result.missingEtaCount, 1);
  assert.equal(result.onTimePercent, 0);
});

test('flags active overdue deliveries and handoffs waiting longer than 15 minutes', () => {
  const result = summarizeMerchantDeliveryReliability({
    now,
    orders: [{
      id: 3,
      status: 'Out for Delivery',
      delivery_eta_minutes: 15,
      delivery_eta_updated_at: '2026-04-20T10:00:00.000Z',
      delivered_at: null
    }, {
      id: 4,
      status: 'Preparing',
      delivery_eta_minutes: null,
      delivery_eta_updated_at: null,
      delivered_at: null
    }],
    events: [{
      order_id: 4,
      event_type: 'ready',
      occurred_at: '2026-04-20T11:30:00.000Z'
    }]
  });

  assert.equal(result.lateDeliveries, 1);
  assert.equal(result.onTimePercent, null);
  assert.equal(result.delayedHandoffs, 1);
  assert.deepEqual(result.attentionOrders.map(order => order.orderId), [4, 3]);
});
