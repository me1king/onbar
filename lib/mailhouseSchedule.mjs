export const MAILHOUSE_MIN_SCHEDULE_DELAY_MS = 5 * 60 * 1000;
export const MAILHOUSE_MAX_SCHEDULE_DELAY_MS = 90 * 24 * 60 * 60 * 1000;

/**
 * @param {unknown} value
 * @param {number} now
 * @returns {string | null}
 */
export function normalizeMailhouseScheduledAt(value, now = Date.now()) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) {
    return null;
  }
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString() !== value) return null;
  if (timestamp < now + MAILHOUSE_MIN_SCHEDULE_DELAY_MS
      || timestamp > now + MAILHOUSE_MAX_SCHEDULE_DELAY_MS) return null;
  return value;
}
