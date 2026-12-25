import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createRequire } from 'node:module';
import { webcrypto } from 'node:crypto';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const source = readFileSync(new URL('../lib/checkoutClientFingerprint.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;
const compiledModule = { exports: {} };
new Function('module', 'exports', compiled)(
  compiledModule,
  compiledModule.exports
);
const { createCheckoutClientFingerprint } = compiledModule.exports;

if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto });
}

const request = {
  items: [{ productId: 7, quantity: 2 }],
  paymentMethod: 'PayHero',
  customerPhone: '+254700000000'
};

test('checkout client fingerprints stay stable for identical requests', async () => {
  assert.equal(
    await createCheckoutClientFingerprint(request, null),
    await createCheckoutClientFingerprint(request, null)
  );
});

test('checkout client fingerprints change when checkout details change', async () => {
  assert.notEqual(
    await createCheckoutClientFingerprint(request, null),
    await createCheckoutClientFingerprint({ ...request, paymentMethod: 'Daraja' }, null)
  );
});

test('checkout client fingerprints are scoped to the signed-in customer', async () => {
  assert.notEqual(
    await createCheckoutClientFingerprint(request, 'first-user'),
    await createCheckoutClientFingerprint(request, 'second-user')
  );
});
