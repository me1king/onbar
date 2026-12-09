import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const source = readFileSync(new URL('../lib/checkoutTotals.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;
const compiledModule = { exports: {} };
new Function('module', 'exports', 'require', compiled)(
  compiledModule,
  compiledModule.exports,
  require
);
const { calculateCheckoutTotal } = compiledModule.exports;
const stockSource = readFileSync(new URL('../lib/checkoutStock.ts', import.meta.url), 'utf8');
const stockCompiled = ts.transpileModule(stockSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;
const stockModule = { exports: {} };
new Function('module', 'exports', 'require', stockCompiled)(
  stockModule,
  stockModule.exports,
  require
);
const { aggregateRequestedQuantities } = stockModule.exports;

test('checkout total includes delivery and subtracts both discount types', () => {
  assert.equal(calculateCheckoutTotal(1800, 150, 100, 50), 1800);
});

test('checkout discounts cannot reduce the payable total below zero', () => {
  assert.equal(calculateCheckoutTotal(100, 0, 200, 300), 0);
});

test('duplicate cart lines are combined before checking available stock', () => {
  const requested = aggregateRequestedQuantities([
    { productId: 7, size: '750ml', quantity: 2 },
    { productId: 7, size: '750ml', quantity: 3 },
    { productId: 7, size: '1L', quantity: 1 }
  ]);

  assert.equal(requested.get('7:750ml'), 5);
  assert.equal(requested.get('7:1L'), 1);
});
