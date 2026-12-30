export type CheckoutReadinessStatus = 'ready' | 'blocked' | 'warning';

export interface CheckoutReadinessCheck {
  id: string;
  label: string;
  status: CheckoutReadinessStatus;
  detail: string;
}

export function isMissingCheckoutIdempotencySchema(error: { message?: string | null } | null | undefined) {
  return typeof error?.message === 'string'
    && /idempotency_key|idempotency_fingerprint/i.test(error.message);
}

export function summarizeCheckoutReadiness(checks: CheckoutReadinessCheck[]) {
  const blockers = checks.filter(check => check.status === 'blocked');
  const warnings = checks.filter(check => check.status === 'warning');
  const status: CheckoutReadinessStatus = blockers.length
    ? 'blocked'
    : warnings.length
      ? 'warning'
      : 'ready';

  return {
    status,
    summary: status === 'blocked'
      ? 'Checkout is blocked until the listed issues are fixed.'
      : status === 'warning'
        ? 'Checkout prerequisites pass, but one or more live checks need attention.'
        : 'Checkout prerequisites and the active payment provider checks are passing.',
    blockers: blockers.map(check => check.detail),
    warnings: warnings.map(check => check.detail)
  };
}
