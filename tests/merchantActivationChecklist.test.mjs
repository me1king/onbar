import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMerchantActivationChecklist } from '../lib/merchantActivationChecklist.mjs';

test('only real published product and recorded order complete their milestones', () => {
  const steps = buildMerchantActivationChecklist({
    products: [
      { id: 'p1', name: 'Pending item', status: 'pending_review', review_note: null },
      { id: 'p2', name: 'Live item', status: 'published', review_note: null }
    ],
    order: { id: 'o1', reference: 'OB-1', status: 'confirmed', payment_status: 'paid' }
  });

  assert.deepEqual(steps.map(step => step.state), ['complete', 'complete', 'complete', 'unavailable']);
  assert.match(steps[1].detail, /Live item is published/);
  assert.match(steps[2].detail, /OB-1/);
  assert.match(steps[3].detail, /no verified merchant payout ledger/i);
});

test('empty records remain incomplete and missing schemas are reported as unavailable', () => {
  const empty = buildMerchantActivationChecklist({ products: [], order: null });
  assert.deepEqual(empty.map(step => step.state), ['complete', 'pending', 'pending', 'unavailable']);

  const unavailable = buildMerchantActivationChecklist({
    products: null,
    productError: 'Product table missing.',
    order: null,
    orderError: 'Order table missing.'
  });
  assert.deepEqual(unavailable.map(step => step.state), ['complete', 'unavailable', 'unavailable', 'unavailable']);
  assert.match(unavailable[1].detail, /Product table missing/);
  assert.match(unavailable[2].detail, /Order table missing/);
});

test('a submitted product stays in progress and retains its real review note', () => {
  const [approval, product] = buildMerchantActivationChecklist({
    products: [{ id: 'p1', name: 'Sample', status: 'rejected', review_note: 'Add a clearer photo.' }],
    order: null
  });

  assert.equal(approval.state, 'complete');
  assert.equal(product.state, 'in_progress');
  assert.match(product.detail, /Add a clearer photo/);
  assert.equal(product.actionHref, '/merchant/dashboard');
});

test('the first-order step links to the real shop when a slug is available', () => {
  const [, , order] = buildMerchantActivationChecklist({
    products: [],
    order: null,
    shopUrl: '/market/store/late-night-shop'
  });

  assert.equal(order.actionLabel, 'Share your live shop');
  assert.equal(order.actionHref, '/market/store/late-night-shop');
});
