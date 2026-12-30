import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const source = readFileSync(new URL('../lib/readJsonResponse.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;
const compiledModule = { exports: {} };
new Function('module', 'exports', 'require', compiled)(
  compiledModule,
  compiledModule.exports,
  require
);
const { readJsonResponse } = compiledModule.exports;

test('readJsonResponse parses JSON responses', async () => {
  const result = await readJsonResponse(new Response('{"orderId":42}'), 'Order service');
  assert.deepEqual(result, { orderId: 42 });
});

test('readJsonResponse reports the status and safe plain-text response', async () => {
  await assert.rejects(
    readJsonResponse(new Response('Payment required', { status: 402 }), 'Order service'),
    /Order service returned a non-JSON response \(HTTP 402\): Payment required\./
  );
});

test('readJsonResponse does not include markup in its error', async () => {
  await assert.rejects(
    readJsonResponse(new Response('<html><body>Payment required</body></html>', { status: 402 }), 'Order service'),
    /Order service returned a non-JSON response \(HTTP 402\)\./
  );
});
