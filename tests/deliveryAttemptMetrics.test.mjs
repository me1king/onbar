import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeFirstAttemptSuccess } from '../lib/deliveryAttemptMetrics.mjs';

test('measures first-attempt success only from completed attempts', () => {
  const result = summarizeFirstAttemptSuccess([
    { order_id: 1, attempt_number: 1, status: 'delivered' },
    { order_id: 2, attempt_number: 1, status: 'failed' },
    { order_id: 2, attempt_number: 2, status: 'delivered' },
    { order_id: 3, attempt_number: 1, status: 'in_progress' }
  ]);

  assert.deepEqual(result, {
    completedWithAttempts: 2,
    firstAttemptSuccessCount: 1,
    firstAttemptSuccessPercent: 50
  });
});

test('reports first-attempt success as unmeasured when no completed attempts are recorded', () => {
  assert.deepEqual(summarizeFirstAttemptSuccess([]), {
    completedWithAttempts: 0,
    firstAttemptSuccessCount: 0,
    firstAttemptSuccessPercent: null
  });
});
