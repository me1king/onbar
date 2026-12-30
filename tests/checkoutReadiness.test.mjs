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
const { isMissingCheckoutIdempotencySchema, summarizeCheckoutReadiness } = compiledModule.exports;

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
