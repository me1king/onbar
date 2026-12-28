import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const source = readFileSync(new URL('../lib/mailhouseCampaignDesign.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;
const compiledModule = { exports: {} };
const mockedRequire = name => {
  if (name === '@/lib/mailhouseAudience') {
    return { MAILHOUSE_TASTE_CATEGORIES: ['gin', 'vodka', 'whiskey', 'wine', 'beer'] };
  }
  if (name === '@/lib/mailhouseThemes') {
    return { MAILHOUSE_CAMPAIGN_THEMES: ['amber', 'ocean', 'forest', 'rose'] };
  }
  return require(name);
};
new Function('require', 'module', 'exports', compiled)(mockedRequire, compiledModule, compiledModule.exports);
const {
  getMailhouseCampaignDesignIssues,
  parseMailhouseCampaignDesign
} = compiledModule.exports;

const completeDesign = {
  audience: 'newsletter',
  tasteCategory: '',
  subject: 'A note from Online Bar',
  previewText: '',
  headline: 'New arrivals',
  story: 'Discover the latest drinks.',
  offer: '',
  ctaLabel: 'Shop now',
  ctaUrl: 'https://www.onlinebar.co.ke/shop',
  heroImageUrl: '',
  businessAddress: 'Nairobi, Kenya',
  theme: 'amber',
  productIds: [],
  alcoholNotice: true
};

test('campaign validator identifies required fields instead of returning a generic error', () => {
  const issues = getMailhouseCampaignDesignIssues({
    ...completeDesign,
    subject: '',
    headline: '',
    story: '',
    ctaLabel: '',
    ctaUrl: '',
    businessAddress: ''
  }, 'https://www.onlinebar.co.ke');

  assert.deepEqual(issues, [
    'Email subject',
    'Email headline',
    'Campaign story',
    'Button text',
    'Button URL',
    'Business postal address'
  ]);
});

test('incomplete campaign designs can be saved as drafts but are not send-ready', () => {
  const draft = {
    ...completeDesign,
    subject: '',
    headline: '',
    story: '',
    ctaLabel: '',
    ctaUrl: '',
    businessAddress: ''
  };

  assert.equal(parseMailhouseCampaignDesign(draft, 'https://www.onlinebar.co.ke', true)?.subject, '');
  assert.equal(parseMailhouseCampaignDesign(draft, 'https://www.onlinebar.co.ke'), null);
  assert.equal(parseMailhouseCampaignDesign({
    ...draft,
    ctaUrl: 'https://external.example/link'
  }, 'https://www.onlinebar.co.ke', true), null);
});

test('valid campaign design passes and links are restricted to the Online Bar HTTPS origin', () => {
  assert.deepEqual(
    getMailhouseCampaignDesignIssues(completeDesign, 'https://www.onlinebar.co.ke'),
    []
  );
  assert.deepEqual(
    getMailhouseCampaignDesignIssues({
      ...completeDesign,
      ctaUrl: 'https://attacker.example/promo',
      heroImageUrl: 'http://images.example/hero.jpg'
    }, 'https://www.onlinebar.co.ke'),
    [
      'Button URL (must be an HTTPS link on the Online Bar domain)',
      'Hero image URL (must be a valid HTTPS link)'
    ]
  );
});

test('taste campaigns require an eligible interest category', () => {
  assert.deepEqual(
    getMailhouseCampaignDesignIssues({ ...completeDesign, audience: 'taste', tasteCategory: '' }, 'https://www.onlinebar.co.ke'),
    ['Customer interest']
  );
});
