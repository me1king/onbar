import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const source = readFileSync(new URL('../lib/checkoutScreenExperiment.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;
const compiledModule = { exports: {} };
new Function('module', 'exports', compiled)(compiledModule, compiledModule.exports);
const {
  assignCheckoutScreen,
  isCheckoutBuyTwoGetOneEligible,
  parseCheckoutScreenExperimentConfig,
  summarizeCheckoutScreenEvents
} = compiledModule.exports;

const experiment = {
  experimentId: '123e4567-e89b-42d3-a456-426614174000',
  mode: 'test',
  rolloutPercent: 50,
  startedAt: '2025-01-01T00:00:00.000Z'
};

test('checkout assignment is stable and only admits analytics-consented visitors', () => {
  const eligibleIds = Array.from({ length: 100 }, (_, index) => `visitor-${index}`)
    .filter(visitorId => assignCheckoutScreen(experiment, visitorId, true).inExperiment);
  assert.ok(eligibleIds.length >= 40 && eligibleIds.length <= 60);
  for (const visitorId of eligibleIds) {
    const assignment = assignCheckoutScreen(experiment, visitorId, true);
    assert.deepEqual(assignCheckoutScreen(experiment, visitorId, true), assignment);
    assert.equal(assignCheckoutScreen(experiment, visitorId, false).inExperiment, false);
    assert.equal(assignCheckoutScreen(experiment, visitorId, false).variant, 'A');
  }
  const onePercentExperiment = { ...experiment, rolloutPercent: 1 };
  const onePercentCohort = Array.from({ length: 10000 }, (_, index) => `small-cohort-${index}`)
    .filter(visitorId => assignCheckoutScreen(onePercentExperiment, visitorId, true).inExperiment);
  assert.ok(onePercentCohort.length >= 70 && onePercentCohort.length <= 130);
});

test('the selected new checkout is served regardless of analytics consent', () => {
  assert.deepEqual(
    assignCheckoutScreen({ ...experiment, mode: 'new' }, '', false),
    { experimentId: experiment.experimentId, variant: 'B', inExperiment: false }
  );
});

test('the buy-two-get-one offer is restricted to the new screen or assigned B test visitors', () => {
  const visitorId = Array.from({ length: 100 }, (_, index) => `visitor-${index}`)
    .find(id => {
      const assignment = assignCheckoutScreen(experiment, id, true);
      return assignment.inExperiment && assignment.variant === 'B';
    });
  assert.ok(visitorId);
  assert.equal(isCheckoutBuyTwoGetOneEligible(experiment, experiment.experimentId, 'B', visitorId), true);
  assert.equal(isCheckoutBuyTwoGetOneEligible(experiment, experiment.experimentId, 'A', visitorId), false);
  assert.equal(isCheckoutBuyTwoGetOneEligible(experiment, 'different-experiment', 'B', visitorId), false);
  assert.equal(isCheckoutBuyTwoGetOneEligible({ ...experiment, mode: 'new' }, null, 'B', ''), true);
  assert.equal(isCheckoutBuyTwoGetOneEligible({ ...experiment, buyTwoGetOneEnabled: false }, experiment.experimentId, 'B', visitorId), false);
  assert.equal(isCheckoutBuyTwoGetOneEligible({ ...experiment, mode: 'new', buyTwoGetOneEnabled: false }, null, 'B', ''), false);
});

test('experiment configuration rejects invalid modes, rollout levels, and incomplete tests', () => {
  assert.equal(parseCheckoutScreenExperimentConfig(experiment)?.mode, 'test');
  assert.equal(parseCheckoutScreenExperimentConfig(experiment)?.buyTwoGetOneEnabled, true);
  assert.equal(parseCheckoutScreenExperimentConfig({ ...experiment, buyTwoGetOneEnabled: false })?.buyTwoGetOneEnabled, false);
  assert.equal(parseCheckoutScreenExperimentConfig({ ...experiment, buyTwoGetOneEnabled: 'off' }), null);
  assert.equal(parseCheckoutScreenExperimentConfig({ ...experiment, rolloutPercent: 3 }), null);
  assert.equal(parseCheckoutScreenExperimentConfig({ ...experiment, experimentId: null }), null);
  assert.equal(parseCheckoutScreenExperimentConfig({ ...experiment, mode: 'other' }), null);
});

test('checkout metrics count unique exposures, orders, conversions, and friction', () => {
  const events = [
    { event_name: 'CHECKOUT_SCREEN_EXPOSURE', anonymous_id: 'a1', payload: { experimentId: experiment.experimentId, variant: 'A' } },
    { event_name: 'CHECKOUT_SCREEN_EXPOSURE', anonymous_id: 'a1', payload: { experimentId: experiment.experimentId, variant: 'A' } },
    { event_name: 'CHECKOUT_SCREEN_ORDER_CREATED', anonymous_id: 'a1', payload: { experimentId: experiment.experimentId, variant: 'A', orderId: 7 } },
    { event_name: 'CHECKOUT_SCREEN_ORDER_CREATED', anonymous_id: 'a1', payload: { experimentId: experiment.experimentId, variant: 'A', orderId: 8 } },
    { event_name: 'CHECKOUT_SCREEN_CONVERSION', anonymous_id: 'a1', payload: { experimentId: experiment.experimentId, variant: 'A', orderId: 7 } },
    { event_name: 'CHECKOUT_SCREEN_CONVERSION', anonymous_id: 'a1', payload: { experimentId: experiment.experimentId, variant: 'A', orderId: 8 } },
    { event_name: 'CHECKOUT_SCREEN_FRICTION', anonymous_id: 'a1', payload: { experimentId: experiment.experimentId, variant: 'A' } },
    { event_name: 'CHECKOUT_SCREEN_EXPOSURE', anonymous_id: 'b1', payload: { experimentId: 'another-test', variant: 'B' } }
  ];
  const metrics = summarizeCheckoutScreenEvents(events, experiment.experimentId, [
    { id: 7, total_price: 2400, delivery_cost: 200, status: 'Paid' },
    { id: 8, total_price: 1100, delivery_cost: 100, status: 'Delivered' }
  ]);
  assert.equal(metrics.A.visitors, 1);
  assert.equal(metrics.A.orders, 2);
  assert.equal(metrics.A.conversions, 1);
  assert.equal(metrics.A.conversionRate, 1);
  assert.equal(metrics.A.revenue, 3200);
  assert.equal(metrics.A.totalCollected, 3500);
  assert.equal(metrics.A.deliveryFees, 300);
  assert.equal(metrics.A.averageOrderValue, 1600);
  assert.equal(metrics.A.revenuePerVisitor, 3200);
  assert.equal(metrics.A.frictionVisitors, 1);
  assert.equal(metrics.A.frictionEvents, 1);
  assert.equal(metrics.B.visitors, 0);
});
