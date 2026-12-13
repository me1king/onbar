import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const migration = readFileSync(new URL('../supabase/MERCHANT_RETENTION_ACTIONS_MIGRATION.sql', import.meta.url), 'utf8');
const route = readFileSync(new URL('../app/api/merchant/events/route.ts', import.meta.url), 'utf8');
const page = readFileSync(new URL('../app/merchant/events/page.tsx', import.meta.url), 'utf8');

test('retention cohorts extend the existing merchant group and consent-gated delivery flow', () => {
  assert.match(migration, /cohort_type IN \('standard', 'lapsed', 'repeat_buyer'\)/);
  assert.match(migration, /p_last_order_at < now\(\) - INTERVAL '30 days'/);
  assert.match(migration, /p_last_order_at >= now\(\) - INTERVAL '180 days'/);
  assert.match(migration, /p_orders_count >= 2/);
  assert.ok((migration.match(/consent\.marketing = TRUE/g) || []).length >= 3);
  assert.ok((migration.match(/consent\.in_app_marketing = TRUE/g) || []).length >= 3);
  assert.match(route, /cohort_type: cohortType/);
});

test('offer outcomes are aggregate, consent-filtered, location-bound, and post-publication', () => {
  assert.match(migration, /merchant_offer_post_outreach_snapshot/);
  assert.match(migration, /delivery\.offer_id/);
  assert.match(migration, /fulfillment\.application_id = p_application_id/);
  assert.match(migration, /order_record\.created_at > offer\.published_at/);
  assert.match(migration, /count\(DISTINCT order_record\.id\)::INTEGER AS post_outreach_orders/);
  assert.match(migration, /CASE WHEN recipients\.eligible_recipients >= 5 THEN outcomes\.post_outreach_orders ELSE NULL END/);
  assert.match(page, /Association only; this does not establish causal lift/);
  assert.match(page, /Post-outreach association · this location/);
});

test('small aggregate audience and post-outreach counts are suppressed in merchant responses', () => {
  assert.match(route, /Number\(count \|\| 0\) >= 5 \? Number\(count\) : null/);
  assert.match(route, /Number\(everyoneCount \|\| 0\) >= 5 \? Number\(everyoneCount\) : null/);
  assert.match(route, /recipientCount >= 5 \? recipientCount : null/);
  assert.match(page, /Suppressed \(<5\)/);
  assert.match(page, /notification count suppressed/);
});
