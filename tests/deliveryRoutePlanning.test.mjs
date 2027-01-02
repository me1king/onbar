import test from 'node:test';
import assert from 'node:assert/strict';
import { getGreedyRoadTimeStopOrder } from '../lib/deliveryRoutePlanning.mjs';

test('orders stops by shortest reachable road time from the rider and each prior stop', () => {
  const durations = [
    [300, 100, 500],
    [0, 400, 50],
    [60, 0, 200],
    [0, 0, 0]
  ];

  assert.deepEqual(getGreedyRoadTimeStopOrder(durations), [1, 0, 2]);
});

test('rejects incomplete or unreachable road-time matrices', () => {
  assert.throws(() => getGreedyRoadTimeStopOrder([[1]]), /at least two stops/);
  assert.throws(
    () => getGreedyRoadTimeStopOrder([[null, null], [null, 1], [1, null]]),
    /could not connect all selected stops/
  );
});
