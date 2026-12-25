/**
 * @param {Array<{ status: unknown }>} attempts
 */
export function summarizePayHeroAttempts(attempts) {
  const summary = {
    total: attempts.length,
    paid: 0,
    failed: 0,
    awaiting: 0,
    needsReview: 0
  };

  for (const attempt of attempts) {
    const status = typeof attempt.status === 'string' ? attempt.status.toLowerCase() : '';
    if (status === 'paid') summary.paid++;
    else if (status === 'failed') summary.failed++;
    else if (status === 'initializing' || status === 'queued') summary.awaiting++;
    else summary.needsReview++;
  }

  return summary;
}
