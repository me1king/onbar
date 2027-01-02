/**
 * Suggests a stop order by repeatedly choosing the reachable stop with the
 * shortest road travel time from the current point. This is a heuristic.
 *
 * @param {Array<Array<number | null>>} durationsSeconds Rows are the rider
 *   location followed by each stop; columns correspond to stops.
 * @returns {number[]} Stop indexes in suggested visit order.
 */
export function getGreedyRoadTimeStopOrder(durationsSeconds) {
  const stopCount = durationsSeconds[0]?.length || 0;
  if (stopCount < 2 || durationsSeconds.length !== stopCount + 1
    || durationsSeconds.some(row => !Array.isArray(row) || row.length !== stopCount)) {
    throw new Error('A route plan requires at least two stops and a complete road-time matrix.');
  }

  const remaining = new Set(Array.from({ length: stopCount }, (_, index) => index));
  const order = [];
  let currentRow = 0;

  while (remaining.size > 0) {
    let nextStop = -1;
    let shortestDuration = Number.POSITIVE_INFINITY;
    for (const stopIndex of remaining) {
      const duration = durationsSeconds[currentRow][stopIndex];
      if (typeof duration === 'number' && Number.isFinite(duration) && duration >= 0
        && duration < shortestDuration) {
        nextStop = stopIndex;
        shortestDuration = duration;
      }
    }
    if (nextStop === -1) {
      throw new Error('The road network could not connect all selected stops.');
    }
    order.push(nextStop);
    remaining.delete(nextStop);
    currentRow = nextStop + 1;
  }

  return order;
}
