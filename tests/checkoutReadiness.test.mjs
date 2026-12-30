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
const { summarizeCheckoutReadiness } = compiledModule.exports;

test('checkout readiness is blocked when any required check fails', () => {
  const result = summarizeCheckoutReadiness([
    { id: 'database', label: 'Database', status: 'ready', detail: 'Connected.' },
    { id: 'idempotency', label: 'Order protection', status: 'blocked', detail: 'Apply the checkout migration.' },
    { id: 'provider', label: 'Provider', status: 'warning', detail: 'No live transaction to inspect.' }
  ]);

  assert.equal(result.status, 'blocked');
  assert.deepEqual(result.blockers, ['Apply the checkout migration.']);
  assert.deepEqual(result.warnings, ['No live transaction to inspect.']);
});

test('checkout readiness distinguishes warnings from blockers', () => {
  const result = summarizeCheckoutReadiness([
    { id: 'database', label: 'Database', status: 'ready', detail: 'Connected.' },
    { id: 'provider', label: 'Provider', status: 'warning', detail: 'No previous payment to verify.' }
  ]);

  assert.equal(result.status, 'warning');
  assert.deepEqual(result.blockers, []);
  assert.deepEqual(result.warnings, ['No previous payment to verify.']);
});

test('checkout readiness is ready only when every required check passes', () => {
  const result = summarizeCheckoutReadiness([
    { id: 'database', label: 'Database', status: 'ready', detail: 'Connected.' },
    { id: 'orders', label: 'Order schema', status: 'ready', detail: 'Columns present.' }
  ]);

  assert.equal(result.status, 'ready');
  assert.match(result.summary, /payment provider checks are passing/);
});
