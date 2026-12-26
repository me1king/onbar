import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const source = readFileSync(new URL('../lib/mailhouseAudience.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;
const compiledModule = { exports: {} };
new Function('module', 'exports', compiled)(compiledModule, compiledModule.exports);
const {
  buildMailhouseTasteAudiences,
  getMailhouseTasteCategories,
  isMailhouseTasteAudienceSafe
} = compiledModule.exports;

test('Mailhouse targeting requires a high-confidence supported taste affinity', () => {
  assert.deepEqual(getMailhouseTasteCategories({
    gin: 80,
    wine: 59,
    beer: 60,
    unknown: 100
  }), ['gin', 'beer']);
});

test('Mailhouse targeting ignores malformed and out-of-range taste data', () => {
  assert.deepEqual(getMailhouseTasteCategories(null), []);
  assert.deepEqual(getMailhouseTasteCategories(['gin']), []);
  assert.deepEqual(getMailhouseTasteCategories({ whiskey: Number.NaN, wine: 101, vodka: '90' }), []);
});

test('Mailhouse suppresses taste audiences that are too small or have invalid sizes', () => {
  assert.equal(isMailhouseTasteAudienceSafe(2), false);
  assert.equal(isMailhouseTasteAudienceSafe(3), true);
  assert.equal(isMailhouseTasteAudienceSafe(Number.NaN), false);
});

test('Mailhouse taste audiences require active email opt-in and every required consent', () => {
  const audiences = buildMailhouseTasteAudiences([
    { id: 'allowed', email: ' opted-in@example.com ', taste_dna: { gin: 80 } },
    { id: 'not-opted-in', email: 'not-opted-in@example.com', taste_dna: { gin: 90 } },
    { id: 'no-personalization', email: 'no-personalization@example.com', taste_dna: { gin: 90 } },
    { id: 'no-marketing', email: 'no-marketing@example.com', taste_dna: { gin: 90 } }
  ], [
    { user_id: 'allowed', analytics: true, personalization: true, marketing: true },
    { user_id: 'not-opted-in', analytics: true, personalization: true, marketing: true },
    { user_id: 'no-personalization', analytics: true, personalization: false, marketing: true },
    { user_id: 'no-marketing', analytics: true, personalization: true, marketing: false }
  ], ['opted-in@example.com', 'no-personalization@example.com', 'no-marketing@example.com']);
  assert.deepEqual([...audiences.get('gin')], ['opted-in@example.com']);
});

const welcomeSource = readFileSync(new URL('../lib/waitlistWelcomeTemplate.ts', import.meta.url), 'utf8');
const welcomeCompiled = ts.transpileModule(welcomeSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;
const welcomeModule = { exports: {} };
new Function('module', 'exports', welcomeCompiled)(welcomeModule, welcomeModule.exports);
const {
  DEFAULT_WAITLIST_WELCOME_TEMPLATE,
  parseWaitlistWelcomeTemplate,
  renderWaitlistWelcomeEmail
} = welcomeModule.exports;

const themesSource = readFileSync(new URL('../lib/mailhouseThemes.ts', import.meta.url), 'utf8');
const themesCompiled = ts.transpileModule(themesSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;
const themesModule = { exports: {} };
new Function('module', 'exports', themesCompiled)(themesModule, themesModule.exports);
const { MAILHOUSE_CAMPAIGN_THEMES, MAILHOUSE_CAMPAIGN_PALETTES } = themesModule.exports;

test('Mailhouse provides ten complete campaign themes, including seven additions', () => {
  assert.equal(MAILHOUSE_CAMPAIGN_THEMES.length, 10);
  assert.deepEqual(MAILHOUSE_CAMPAIGN_THEMES.slice(3), [
    'ocean', 'forest', 'rose', 'slate', 'citrus', 'ruby', 'lavender'
  ]);
  for (const theme of MAILHOUSE_CAMPAIGN_THEMES) {
    assert.ok(MAILHOUSE_CAMPAIGN_PALETTES[theme].background);
    assert.ok(MAILHOUSE_CAMPAIGN_PALETTES[theme].accent);
  }
});

test('Waitlist welcome templates are editable, validated, and safely rendered', () => {
  const template = {
    ...DEFAULT_WAITLIST_WELCOME_TEMPLATE,
    subject: 'Hello there',
    headline: 'Welcome, {{firstName}}',
    intro: '<b>Welcome</b> to your account.'
  };
  assert.deepEqual(parseWaitlistWelcomeTemplate(template), template);
  assert.equal(parseWaitlistWelcomeTemplate({ ...template, subject: ' ' }), null);
  const email = renderWaitlistWelcomeEmail({
    template,
    firstName: '<Customer>',
    shopUrl: 'https://onlinebar.co.ke/shop'
  });
  assert.equal(email.subject, 'Hello there');
  assert.match(email.text, /Welcome, <Customer>/);
  assert.match(email.html, /Welcome, &lt;Customer&gt;/);
  assert.match(email.html, /&lt;b&gt;Welcome&lt;\/b&gt;/);
  assert.doesNotMatch(email.html, /<b>Welcome<\/b>/);
});
