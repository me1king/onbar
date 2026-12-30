import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const source = readFileSync(new URL('../lib/publicLaunchGate.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;
const compiledModule = { exports: {} };
new Function('module', 'exports', 'require', compiled)(
  compiledModule,
  compiledModule.exports,
  require
);
const { isPublicLaunchGateExemptPath, isPublicSiteLocked } = compiledModule.exports;

test('checkout routes stay available while the public catalog launch gate is active', () => {
  for (const path of [
    '/checkout',
    '/checkout/success',
    '/api/checkout/orders',
    '/api/checkout/screen-experiment',
    '/api/orders/status',
    '/api/paystack/verify-order',
    '/api/payhero/orders/webhook',
    '/api/mpesa/orders/webhook/abc123',
    '/split-pay/token',
    '/api/split-pay/token',
    '/api/payhero/split-orders/webhook',
    '/api/mpesa/split/webhook/token'
  ]) {
    assert.equal(isPublicLaunchGateExemptPath(path), true, `${path} should bypass the launch gate`);
  }
});

test('launch gate continues to block catalog pages and APIs', () => {
  assert.equal(isPublicSiteLocked({ active: true, releaseAt: null }), true);
  assert.equal(isPublicLaunchGateExemptPath('/shop'), false);
  assert.equal(isPublicLaunchGateExemptPath('/api/catalog/categories'), false);
  assert.equal(isPublicLaunchGateExemptPath('/api/catalog/products'), false);
});

test('unrelated pages are not accidentally exempted by checkout path matching', () => {
  assert.equal(isPublicLaunchGateExemptPath('/checkout-help'), false);
  assert.equal(isPublicLaunchGateExemptPath('/api/checkout-admin'), false);
});
