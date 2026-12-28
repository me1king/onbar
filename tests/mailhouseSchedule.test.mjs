import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAILHOUSE_MAX_SCHEDULE_DELAY_MS,
  MAILHOUSE_MIN_SCHEDULE_DELAY_MS,
  normalizeMailhouseScheduledAt
} from '../lib/mailhouseSchedule.mjs';

const now = Date.parse('2026-01-01T00:00:00.000Z');

test('accepts a UTC schedule within the supported window', () => {
  const schedule = new Date(now + MAILHOUSE_MIN_SCHEDULE_DELAY_MS + 1000).toISOString();
  assert.equal(normalizeMailhouseScheduledAt(schedule, now), schedule);
});

test('rejects schedules that are too soon, too far away, or not canonical UTC', () => {
  assert.equal(
    normalizeMailhouseScheduledAt(new Date(now + MAILHOUSE_MIN_SCHEDULE_DELAY_MS - 1).toISOString(), now),
    null
  );
  assert.equal(
    normalizeMailhouseScheduledAt(new Date(now + MAILHOUSE_MAX_SCHEDULE_DELAY_MS + 1).toISOString(), now),
    null
  );
  assert.equal(normalizeMailhouseScheduledAt('2026-01-01T00:10:00Z', now), null);
  assert.equal(normalizeMailhouseScheduledAt('not-a-date', now), null);
});
