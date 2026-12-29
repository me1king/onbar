import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const source = readFileSync(new URL('../lib/checkoutBuyTwoGetOne.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;
const compiledModule = { exports: {} };
new Function('module', 'exports', compiled)(compiledModule, compiledModule.exports);
const { getBuyTwoGetOneFreeQuantity, getBuyTwoGetOneOffer } = compiledModule.exports;

test('buy-two-get-one counts one free same-product unit for every complete group of three', () => {
  assert.equal(getBuyTwoGetOneFreeQuantity(1), 0);
  assert.equal(getBuyTwoGetOneFreeQuantity(2), 0);
  assert.equal(getBuyTwoGetOneFreeQuantity(3), 1);
  assert.equal(getBuyTwoGetOneFreeQuantity(6), 2);
  assert.equal(getBuyTwoGetOneFreeQuantity(-1), 0);
});

test('the checkout upsell shows only the incremental paid cost to reach the next free unit', () => {
  assert.deepEqual(getBuyTwoGetOneOffer(1, 1200), {
    unitsToAdd: 2,
    freeUnitsToAdd: 1,
    extraCost: 1200
  });
  assert.deepEqual(getBuyTwoGetOneOffer(2, 1200), {
    unitsToAdd: 1,
    freeUnitsToAdd: 1,
    extraCost: 0
  });
  assert.equal(getBuyTwoGetOneOffer(1, -1), null);
});
