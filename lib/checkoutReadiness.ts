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

export function getMissingPostgrestColumn(error: {
  code?: string | null;
  message?: string | null;
} | null | undefined) {
  if (error?.code !== 'PGRST204' || typeof error.message !== 'string') return null;
  const match = error.message.match(
    /Could not find the '([^']+)' column of '([^']+)' in the schema cache/i
  );
  return match ? { column: match[1], table: match[2] } : null;
}

const OPTIONAL_ORDER_ATTRIBUTION_COLUMNS = new Set([
  'analytics_session_id',
  'attribution_id',
  'last_touch_source',
  'last_touch_medium',
  'last_touch_campaign',
  'last_touch_id',
  'last_touch_content'
]);

export function getMissingOptionalOrderAttributionColumn(error: {
  code?: string | null;
  message?: string | null;
} | null | undefined) {
  const missingColumn = getMissingPostgrestColumn(error);
  return missingColumn?.table === 'orders'
    && OPTIONAL_ORDER_ATTRIBUTION_COLUMNS.has(missingColumn.column)
    ? missingColumn.column
    : null;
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
