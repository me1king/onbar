import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const scriptPath = fileURLToPath(new URL('../scripts/run-payment-reconciliation.mjs', import.meta.url));

function runWorkflow(overrides = {}) {
  const result = spawnSync(process.execPath, [scriptPath], {
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH || '',
      ...overrides
    }
  });
  assert.equal(result.error, undefined);
  return result;
}

test('payment reconciliation workflow requires its production secrets', () => {
  const result = runWorkflow();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Set PRODUCTION_BASE_URL and PAYMENT_RECONCILIATION_SECRET/);
});

test('payment reconciliation workflow rejects weak secrets and insecure URLs', () => {
  const weakSecret = runWorkflow({
    PRODUCTION_BASE_URL: 'https://onlinebar.example',
    PAYMENT_RECONCILIATION_SECRET: 'too-short'
  });
  assert.notEqual(weakSecret.status, 0);
  assert.match(weakSecret.stderr, /at least 32 characters/);

  const insecureUrl = runWorkflow({
    PRODUCTION_BASE_URL: 'http://onlinebar.example',
    PAYMENT_RECONCILIATION_SECRET: 'a'.repeat(40)
  });
  assert.notEqual(insecureUrl.status, 0);
  assert.match(insecureUrl.stderr, /credential-free HTTPS URL/);
});
