import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const source = readFileSync(new URL('../lib/jmsurfMail.server.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;

function loadMailModule() {
  const calls = [];
  class MockResend {
    constructor(apiKey) {
      calls.push({ apiKey });
      this.emails = {
        send: async (...args) => {
          calls.push({ email: args[0], options: args[1] });
          return { data: { id: 'resend-test-id' }, error: null };
        }
      };
    }
  }
  const compiledModule = { exports: {} };
  const mockedRequire = name => {
    if (name === 'server-only') return {};
    if (name === 'resend') return { Resend: MockResend };
    return require(name);
  };
  new Function('require', 'module', 'exports', compiled)(mockedRequire, compiledModule, compiledModule.exports);
  return { ...compiledModule.exports, calls };
}

async function withEmailEnvironment(values, run) {
  const keys = ['RESEND_API_KEY', 'RESEND_FROM_EMAIL', 'JMSURF_MAIL_KEY', 'JMSURF_FROM_EMAIL'];
  const original = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  for (const key of keys) {
    if (Object.hasOwn(values, key)) process.env[key] = values[key];
    else delete process.env[key];
  }
  try {
    return await run();
  } finally {
    for (const key of keys) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  }
}

test('Resend is the only sender even when legacy JMSURF credentials exist', async () => {
  await withEmailEnvironment({
    RESEND_API_KEY: 'resend-test-key',
    RESEND_FROM_EMAIL: 'Online Bar <mail@example.com>',
    JMSURF_MAIL_KEY: 'jmsurf-test-key',
    JMSURF_FROM_EMAIL: 'legacy@example.com'
  }, async () => {
    const { getTransactionalEmailConfig, sendTransactionalEmail, calls } = loadMailModule();
    assert.deepEqual(getTransactionalEmailConfig(), {
      provider: 'Resend',
      from: 'Online Bar <mail@example.com>',
      configured: true
    });

    const result = await sendTransactionalEmail({
      to: 'operator@example.com',
      subject: 'Resend provider test',
      html: '<p>Test</p>',
      idempotencyKey: 'resend-provider-test'
    });

    assert.deepEqual(result, { provider: 'Resend', messageId: 'resend-test-id' });
    assert.equal(calls[0].apiKey, 'resend-test-key');
    assert.equal(calls[1].email.from, 'Online Bar <mail@example.com>');
    assert.deepEqual(calls[1].options, { idempotencyKey: 'resend-provider-test' });
  });
});

test('JMSURF credentials alone do not configure or send email', async () => {
  await withEmailEnvironment({
    RESEND_API_KEY: 'resend-test-key',
    JMSURF_MAIL_KEY: 'jmsurf-test-key',
    JMSURF_FROM_EMAIL: 'legacy@example.com'
  }, async () => {
    const { getTransactionalEmailConfig, sendTransactionalEmail, calls } = loadMailModule();
    assert.deepEqual(getTransactionalEmailConfig(), {
      provider: null,
      from: '',
      configured: false
    });
    await assert.rejects(
      sendTransactionalEmail({ to: 'operator@example.com', subject: 'Test', html: '<p>Test</p>' }),
      /Set RESEND_API_KEY and RESEND_FROM_EMAIL/
    );
    assert.deepEqual(calls, []);
  });
});
