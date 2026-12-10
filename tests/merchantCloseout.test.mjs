import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const source = readFileSync(new URL('../lib/merchantCloseout.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;
const compiledModule = { exports: {} };
new Function('module', 'exports', 'require', compiled)(compiledModule, compiledModule.exports, require);
const { addKenyaCalendarDays, calculateCollectionGap, isValidCloseoutAmount, kenyaDateFromTimestamp, kenyaDayBounds } = compiledModule.exports;

test('daily closeout boundaries and dates use the Kenya business day', () => {
  assert.deepEqual(kenyaDayBounds('2025-01-01'), {
    startAt: '2025-01-01T00:00:00+03:00',
    endAt: '2025-01-02T00:00:00+03:00'
  });
  assert.equal(kenyaDateFromTimestamp('2025-01-01T20:59:59.999Z'), '2025-01-01');
  assert.equal(kenyaDateFromTimestamp('2025-01-01T21:00:00.000Z'), '2025-01-02');
  assert.equal(addKenyaCalendarDays('2024-02-28', 1), '2024-02-29');
});

test('collection gaps include refunds and accept valid two-decimal KES amounts', () => {
  assert.equal(calculateCollectionGap(1200, 100, 500, 550), 50);
  assert.equal(calculateCollectionGap(800, 0, 500, 300), 0);
  assert.equal(isValidCloseoutAmount(19.99), true);
  assert.equal(isValidCloseoutAmount(19.999), false);
  assert.equal(isValidCloseoutAmount(-1), false);
});
