import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const source = readFileSync(new URL('../lib/marketingCampaignLinks.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;
const compiledModule = { exports: {} };
new Function('module', 'exports', compiled)(compiledModule, compiledModule.exports);
const { buildMarketingCampaignLink } = compiledModule.exports;

test('builds channel-attributed Find Your Pour links for campaign drafts', () => {
  const link = new URL(buildMarketingCampaignLink({
    origin: 'https://onlinebar.co.ke',
    destination: 'quiz',
    productId: 42,
    campaignName: 'Holiday Drinks 2026',
    channel: 'instagram'
  }));

  assert.equal(link.pathname, '/find-your-pour');
  assert.equal(link.searchParams.get('utm_source'), 'instagram');
  assert.equal(link.searchParams.get('utm_medium'), 'social');
  assert.equal(link.searchParams.get('utm_campaign'), 'holiday-drinks-2026');
  assert.equal(link.searchParams.get('utm_id'), 'holiday-drinks-2026-instagram');
  assert.equal(link.searchParams.get('utm_content'), 'quiz-product-42');
});

test('keeps product campaigns linked to their product page and safely names blank campaigns', () => {
  const link = new URL(buildMarketingCampaignLink({
    origin: 'https://onlinebar.co.ke',
    destination: 'product',
    productId: 7,
    campaignName: ' !!! ',
    channel: 'email'
  }));

  assert.equal(link.pathname, '/product/7');
  assert.equal(link.searchParams.get('utm_campaign'), 'onlinebar-campaign');
  assert.equal(link.searchParams.get('utm_source'), 'email');
  assert.equal(link.searchParams.get('utm_medium'), 'email');
});

test('builds Facebook and X links with channel-specific attribution', () => {
  for (const channel of ['facebook', 'x']) {
    const link = new URL(buildMarketingCampaignLink({
      origin: 'https://onlinebar.co.ke',
      destination: 'product',
      productId: 7,
      campaignName: 'New Drinks',
      channel
    }));
    assert.equal(link.searchParams.get('utm_source'), channel);
    assert.equal(link.searchParams.get('utm_medium'), 'social');
    assert.equal(link.searchParams.get('utm_id'), `new-drinks-${channel}`);
  }
});
