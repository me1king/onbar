import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const source = readFileSync(new URL('../lib/checkoutReadiness.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;
const compiledModule = { exports: {} };
new Function('module', 'exports', 'require', compiled)(
  compiledModule,
  compiledModule.exports,
  require
);
const {
  getMissingOptionalOrderAttributionColumn,
  getMissingPostgrestColumn,
  isMissingCheckoutIdempotencySchema,
  summarizeCheckoutReadiness
} = compiledModule.exports;

test('checkout readiness is blocked when any required check fails', () => {
  const result = summarizeCheckoutReadiness([
    { id: 'database', label: 'Database', status: 'ready', detail: 'Connected.' },
    { id: 'orders', label: 'Order schema', status: 'blocked', detail: 'Order table is missing.' },
    { id: 'provider', label: 'Provider', status: 'warning', detail: 'No live transaction to inspect.' }
  ]);

  assert.equal(result.status, 'blocked');
  assert.deepEqual(result.blockers, ['Order table is missing.']);
  assert.deepEqual(result.warnings, ['No live transaction to inspect.']);
});

test('missing retry-safety migration is a warning rather than a checkout blocker', () => {
  const result = summarizeCheckoutReadiness([
    { id: 'database', label: 'Database', status: 'ready', detail: 'Connected.' },
    { id: 'orders', label: 'Order schema', status: 'ready', detail: 'Orders can be saved.' },
    { id: 'retry-safety', label: 'Retry protection', status: 'warning', detail: 'Duplicate protection is not installed.' }
  ]);

  assert.equal(result.status, 'warning');
  assert.deepEqual(result.blockers, []);
  assert.deepEqual(result.warnings, ['Duplicate protection is not installed.']);
});

test('checkout readiness is ready only when every required check passes', () => {
  const result = summarizeCheckoutReadiness([
    { id: 'database', label: 'Database', status: 'ready', detail: 'Connected.' },
    { id: 'orders', label: 'Order schema', status: 'ready', detail: 'Columns present.' }
  ]);

  assert.equal(result.status, 'ready');
  assert.match(result.summary, /payment provider checks are passing/);
});

test('checkout recognizes only missing idempotency columns as optional schema gaps', () => {
  assert.equal(isMissingCheckoutIdempotencySchema({
    message: "column orders.idempotency_key does not exist"
  }), true);
  assert.equal(isMissingCheckoutIdempotencySchema({
    message: "Could not find the 'idempotency_fingerprint' column in the schema cache"
  }), true);
  assert.equal(isMissingCheckoutIdempotencySchema({
    message: "column orders.customer_phone does not exist"
  }), false);
  assert.equal(isMissingCheckoutIdempotencySchema(null), false);
});

test('checkout identifies missing columns reported by the PostgREST schema cache', () => {
  assert.deepEqual(getMissingPostgrestColumn({
    code: 'PGRST204',
    message: "Could not find the 'analytics_session_id' column of 'orders' in the schema cache"
  }), {
    column: 'analytics_session_id',
    table: 'orders'
  });
  assert.equal(getMissingPostgrestColumn({
    code: 'PGRST204',
    message: 'A different PostgREST error'
  }), null);
  assert.equal(getMissingPostgrestColumn({
    code: '23502',
    message: "Could not find the 'analytics_session_id' column of 'orders' in the schema cache"
  }), null);
});

test('checkout treats campaign attribution fields as optional when their migration is missing', () => {
  assert.equal(getMissingOptionalOrderAttributionColumn({
    code: 'PGRST204',
    message: "Could not find the 'analytics_session_id' column of 'orders' in the schema cache"
  }), 'analytics_session_id');
  assert.equal(getMissingOptionalOrderAttributionColumn({
    code: 'PGRST204',
    message: "Could not find the 'customer_phone' column of 'orders' in the schema cache"
  }), null);
  assert.equal(getMissingOptionalOrderAttributionColumn({
    code: 'PGRST204',
    message: "Could not find the 'last_touch_source' column of 'customer_sessions' in the schema cache"
  }), null);
});
