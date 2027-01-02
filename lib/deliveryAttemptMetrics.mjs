/**
 * Counts first-attempt success only for completed deliveries with recorded attempts.
 *
 * @param {Array<{order_id: number | string; attempt_number: number; status: string}>} attempts
 */
export function summarizeFirstAttemptSuccess(attempts) {
  const deliveredByOrder = new Map();
  for (const attempt of attempts) {
    if (attempt.status !== 'delivered') continue;
    const orderId = String(attempt.order_id);
    const attemptNumbers = deliveredByOrder.get(orderId) || [];
    attemptNumbers.push(Number(attempt.attempt_number));
    deliveredByOrder.set(orderId, attemptNumbers);
  }

  const completedWithAttempts = deliveredByOrder.size;
  const firstAttemptSuccessCount = [...deliveredByOrder.values()]
    .filter(numbers => numbers.includes(1)).length;

  return {
    completedWithAttempts,
    firstAttemptSuccessCount,
    firstAttemptSuccessPercent: completedWithAttempts
      ? Math.round((firstAttemptSuccessCount / completedWithAttempts) * 100)
      : null
  };
}
