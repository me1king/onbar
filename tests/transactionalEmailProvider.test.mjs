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

const themesSource = readFileSync(new URL('../lib/mailhouseThemes.ts', import.meta.url), 'utf8');
const themesCompiled = ts.transpileModule(themesSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;
const themesModule = { exports: {} };
new Function('module', 'exports', themesCompiled)(themesModule, themesModule.exports);

const flowSource = readFileSync(new URL('../lib/mailhouseEmailFlows.ts', import.meta.url), 'utf8');
const flowCompiled = ts.transpileModule(flowSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;
const flowModule = { exports: {} };
const flowRequire = name => name === '@/lib/mailhouseThemes' ? themesModule.exports : require(name);
new Function('require', 'module', 'exports', flowCompiled)(flowRequire, flowModule, flowModule.exports);

function loadMailModule(settingsValue = null) {
  const calls = [];
  const database = {
    from: table => {
      assert.equal(table, 'settings');
      const query = {
        select() { return this; },
        eq(key, value) {
          assert.equal(key, 'key');
          assert.equal(value, flowModule.exports.MAILHOUSE_EMAIL_FLOW_SETTINGS_KEY);
          return this;
        },
        maybeSingle: async () => ({ data: settingsValue, error: null })
      };
      return query;
    }
  };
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
    if (name === '@/lib/serverSupabase') {
      return { createServerSupabaseClient: () => settingsValue ? database : null };
    }
    if (name === '@/lib/mailhouseEmailFlows') return flowModule.exports;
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

test('enabled Mailhouse flows customize transactional Resend email without changing its provider', async () => {
  await withEmailEnvironment({
    RESEND_API_KEY: 'resend-test-key',
    RESEND_FROM_EMAIL: 'mail@example.com'
  }, async () => {
    const template = {
      ...flowModule.exports.createDefaultMailhouseEmailFlowTemplate(),
      enabled: true,
      subject: 'Customized welcome',
      body: 'Before {{content}} after'
    };
    const settingsValue = {
      value: { templates: { customer_welcome: template } }
    };
    const { sendTransactionalEmail, calls } = loadMailModule(settingsValue);
    const result = await sendTransactionalEmail({
      to: 'customer@example.com',
      subject: 'Original welcome',
      html: '<p>Welcome content</p>',
      text: 'Welcome content',
      flowId: 'customer_welcome'
    });

    assert.equal(result.provider, 'Resend');
    assert.equal(calls[1].email.subject, 'Customized welcome');
    assert.match(calls[1].email.html, /Before <p>Welcome content<\/p> after/);
    assert.match(calls[1].email.text, /Before Welcome content after/);
  });
});
