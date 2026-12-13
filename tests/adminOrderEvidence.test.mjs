import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeComplaintPatterns } from '../lib/adminOrderEvidence.mjs';

test('repeat flags count distinct orders, not multiple reports on one order', () => {
  const summary = summarizeComplaintPatterns({
    customerReports: [{ order_id: 7 }, { order_id: 7 }],
    riderLinkedReports: [{ order_id: 7 }, { order_id: 8 }]
  });

  assert.equal(summary.customer.reportCount, 2);
  assert.equal(summary.customer.orderCount, 1);
  assert.equal(summary.customer.repeatFlag, false);
  assert.equal(summary.riderLinkedOrders.repeatFlag, true);
});

test('partial and unavailable histories do not create a false negative repeat flag', () => {
  const summary = summarizeComplaintPatterns({
    customerReports: [{ order_id: 1 }],
    riderLinkedReports: null,
    customerComplete: false
  });

  assert.equal(summary.customer.coverage, 'partial');
  assert.equal(summary.customer.repeatFlag, null);
  assert.equal(summary.riderLinkedOrders.coverage, 'unavailable');
  assert.equal(summary.riderLinkedOrders.reportCount, null);
});

test('pattern interpretation explicitly avoids fault or penalty conclusions', () => {
  const summary = summarizeComplaintPatterns({
    customerReports: [],
    riderLinkedReports: []
  });

  assert.match(summary.interpretation, /do not establish fault, fraud, or grounds for a penalty/);
});
