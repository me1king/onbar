import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const source = readFileSync(new URL('../lib/merchantDocuments.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;
const compiledModule = { exports: {} };
new Function('module', 'exports', compiled)(compiledModule, compiledModule.exports);
const { readMerchantDocumentResponse } = compiledModule.exports;

test('document response parser preserves JSON API errors', async () => {
  const response = new Response(JSON.stringify({ error: 'File rejected.' }), {
    status: 400,
    headers: { 'content-type': 'application/json' }
  });
  assert.deepEqual(await readMerchantDocumentResponse(response, 'Upload'), { error: 'File rejected.' });
});

test('document response parser reports plain-text proxy errors without JSON parse noise', async () => {
  const response = new Response('Request Error: upstream request failed', {
    status: 502,
    headers: { 'content-type': 'text/plain' }
  });
  await assert.rejects(
    readMerchantDocumentResponse(response, 'Application submission'),
    /Application submission returned an unexpected response \(HTTP 502\): Request Error: upstream request failed/
  );
});

test('document response parser gives actionable guidance for oversized proxy responses', async () => {
  const response = new Response('Request Entity Too Large', {
    status: 413,
    headers: { 'content-type': 'text/plain' }
  });
  await assert.rejects(
    readMerchantDocumentResponse(response, 'Application submission'),
    /each file at 4 MB or less.*under 15 MB/
  );
});
