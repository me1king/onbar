import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const source = readFileSync(new URL('../lib/merchantContainerBalances.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;
const compiledModule = { exports: {} };
new Function('module', 'exports', 'require', compiled)(compiledModule, compiledModule.exports, require);
const { calculateOutstandingContainers } = compiledModule.exports;

test('container ledger balances issued and returned quantities by container type', () => {
  assert.deepEqual(calculateOutstandingContainers([
    { container_type: 'crate', movement_type: 'issued', quantity: 12 },
    { container_type: 'crate', movement_type: 'returned', quantity: 5 },
    { container_type: 'bottle', movement_type: 'issued', quantity: 7 }
  ]), [['crate', 7], ['bottle', 7]]);
});

test('damaged and written-off containers remain visible for manual reconciliation', () => {
  assert.deepEqual(calculateOutstandingContainers([
    { container_type: 'keg', movement_type: 'issued', quantity: 3 },
    { container_type: 'keg', movement_type: 'damaged', quantity: 1 },
    { container_type: 'keg', movement_type: 'written_off', quantity: 1 }
  ]), [['keg', 3]]);
});
