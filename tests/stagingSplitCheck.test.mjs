import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const scriptPath = fileURLToPath(new URL('../scripts/check-staging-split-payment.mjs', import.meta.url));

function runCheck(overrides = {}) {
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

test('staging split check requires a URL and link token', () => {
  const result = runCheck();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Set STAGING_BASE_URL and STAGING_SPLIT_PAYMENT_TOKEN/);
});

test('staging split check rejects malformed tokens and non-HTTPS URLs', () => {
  const malformedToken = runCheck({
    STAGING_BASE_URL: 'https://staging.example.test',
    STAGING_SPLIT_PAYMENT_TOKEN: 'not-a-token'
  });
  assert.notEqual(malformedToken.status, 0);
  assert.match(malformedToken.stderr, /64-character token/);

  const insecureUrl = runCheck({
    STAGING_BASE_URL: 'http://staging.example.test',
    STAGING_SPLIT_PAYMENT_TOKEN: 'a'.repeat(64)
  });
  assert.notEqual(insecureUrl.status, 0);
  assert.match(insecureUrl.stderr, /must use HTTPS/);
});
