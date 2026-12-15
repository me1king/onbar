import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const libDirectory = new URL('../lib/', import.meta.url);
const moduleCache = new Map();
function loadModule(fileName) {
  if (moduleCache.has(fileName)) return moduleCache.get(fileName).exports;
  const compiledModule = { exports: {} };
  moduleCache.set(fileName, compiledModule);
  const source = readFileSync(new URL(fileName, libDirectory), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
  }).outputText;
  const localRequire = moduleName => moduleName.startsWith('@/lib/')
    ? loadModule(`${moduleName.slice('@/lib/'.length)}.ts`)
    : require(moduleName);
  new Function('module', 'exports', 'require', compiled)(compiledModule, compiledModule.exports, localRequire);
  return compiledModule.exports;
}
const { getMerchantPlanAccessSource, hasMerchantPlanFeatureAccess, isMerchantPlanCurrentlyActive } = loadModule('merchantPlanAccess.ts');

const enrollment = overrides => ({
  id: 'enrollment-1',
  plan: 'growth',
  status: 'active',
  activated_at: '2025-01-01T10:00:00.000Z',
  trial_days: 35,
  ...overrides
});

test('Growth trial entitlements end after the agreed Kenya-local trial period', () => {
  const { MERCHANT_TRIAL_DAYS, getExpectedMerchantPilotReviews } = loadModule('merchantBilling.ts');
  assert.equal(MERCHANT_TRIAL_DAYS, 35);
  assert.equal(getExpectedMerchantPilotReviews(MERCHANT_TRIAL_DAYS), 5);
  assert.equal(isMerchantPlanCurrentlyActive(enrollment(), [], '2025-02-04'), true);
  assert.equal(isMerchantPlanCurrentlyActive(enrollment(), [], '2025-02-05'), false);
  assert.equal(isMerchantPlanCurrentlyActive(enrollment({ status: 'cancelled' }), [], '2025-01-02'), false);
});

test('paid invoices grant access only for their own active billing period', () => {
  const period = [{ enrollment_id: 'enrollment-1', period_start: '2025-04-01', period_end: '2025-04-30' }];
  assert.equal(isMerchantPlanCurrentlyActive(enrollment({ status: 'completed' }), period, '2025-04-15'), true);
  assert.equal(isMerchantPlanCurrentlyActive(enrollment({ status: 'completed' }), period, '2025-05-01'), false);
  assert.equal(isMerchantPlanCurrentlyActive(enrollment({ id: 'other' }), period, '2025-04-15'), false);
});

test('zero-trial self-service subscriptions are labeled paid rather than trial', () => {
  const selfService = enrollment({ trial_days: 0 });
  assert.equal(isMerchantPlanCurrentlyActive(selfService, [
    { enrollment_id: selfService.id, period_start: '2025-01-01', period_end: '2025-01-31' }
  ], '2025-01-15'), true);
  assert.equal(getMerchantPlanAccessSource(selfService, '2025-01-15'), 'paid');
  assert.equal(getMerchantPlanAccessSource(enrollment(), '2025-01-15'), 'trial');
});

test('Starter cannot use Growth marketing features but higher plans can', () => {
  assert.equal(hasMerchantPlanFeatureAccess('starter'), false);
  assert.equal(hasMerchantPlanFeatureAccess('growth'), true);
  assert.equal(hasMerchantPlanFeatureAccess('multi_location'), true);
  assert.equal(hasMerchantPlanFeatureAccess('unknown'), false);
});

test('plan feature entitlements are additive and unknown plans receive no features', () => {
  const { hasMerchantPlanFeature } = loadModule('merchantPlanAccess.ts');
  const growthFeatures = [
    'staffManagement',
    'supplierProcurement',
    'customerInsights',
    'profitAnalytics',
    'customerMarketing',
    'expenseLedger',
    'operationsToolkit',
    'riderTracking'
  ];
  for (const feature of growthFeatures) {
    assert.equal(hasMerchantPlanFeature('starter', feature), false, `Starter must not include ${feature}`);
    assert.equal(hasMerchantPlanFeature('growth', feature), true, `Growth must include ${feature}`);
    assert.equal(hasMerchantPlanFeature('multi_location', feature), true, `Multi-location must include ${feature}`);
  }
  for (const feature of ['multiLocation', 'advancedProductInsights']) {
    assert.equal(hasMerchantPlanFeature('starter', feature), false);
    assert.equal(hasMerchantPlanFeature('growth', feature), false);
    assert.equal(hasMerchantPlanFeature('multi_location', feature), true);
  }
  for (const feature of [...growthFeatures, 'multiLocation', 'advancedProductInsights']) {
    assert.equal(hasMerchantPlanFeature('unknown', feature), false, `Unknown plans must not include ${feature}`);
  }
});

test('gross profit is withheld when any sold units lack recorded cost', () => {
  const { calculateMerchantGrossProfit } = require('../lib/merchantProfit.mjs');
  assert.deepEqual(calculateMerchantGrossProfit([
    { quantity: 2, revenue: 500, unitCost: 150 },
    { quantity: 1, revenue: 250, unitCost: null }
  ]), {
    revenueKsh: 750,
    knownCostKsh: 300,
    grossProfitKsh: null,
    costedUnits: 2,
    missingCostUnits: 1,
    costCoveragePercent: 67
  });
  assert.equal(calculateMerchantGrossProfit([
    { quantity: 2, revenue: 500, unitCost: 150 }
  ]).grossProfitKsh, 200);
});

test('restock suggestions use recorded delivered sales and respect saved low-stock thresholds', () => {
  const { calculateRestockRecommendations } = require('../lib/merchantRestock.mjs');
  assert.deepEqual(calculateRestockRecommendations({
    products: [{ id: 1, name: 'Soda' }, { id: 2, name: 'Water' }],
    stock: [{ productId: 1, available: 2 }, { productId: 2, available: 1 }],
    thresholds: [{ productId: 1, threshold: 5 }, { productId: 2, threshold: 0 }],
    sales: [{ productId: 1, quantity: 30 }]
  }), [{
    productId: 1,
    name: 'Soda',
    available: 2,
    threshold: 5,
    soldUnits30d: 30,
    suggestedUnits: 12
  }]);
});

test('merchant rider location is exposed only for verified online riders with a fresh valid point', () => {
  const { getFreshRiderLocation } = require('../lib/merchantRiderTracking.mjs');
  const now = Date.parse('2026-12-15T10:00:00.000Z');
  const valid = {
    verificationStatus: 'Verified',
    status: 'Delivering',
    latitude: -1.286389,
    longitude: 36.817223,
    updatedAt: new Date(now - 30_000).toISOString(),
    now
  };
  assert.deepEqual(getFreshRiderLocation(valid), {
    latitude: -1.2864,
    longitude: 36.8172,
    updatedAt: new Date(now - 30_000).toISOString()
  });
  assert.equal(getFreshRiderLocation({ ...valid, updatedAt: new Date(now - 121_000).toISOString() }), null);
  assert.equal(getFreshRiderLocation({ ...valid, verificationStatus: 'Pending' }), null);
  assert.equal(getFreshRiderLocation({ ...valid, status: 'Offline' }), null);
  assert.equal(getFreshRiderLocation({ ...valid, latitude: 91 }), null);
});
