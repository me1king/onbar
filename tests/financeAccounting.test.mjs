import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateUnitEconomics,
  summarizeFinanceJournal,
  summarizeMonthlySalesForecast
} from '../lib/financeAccounting.mjs';

const completeScenario = {
  sellPrice: 1000,
  landedCost: 600,
  packagingCost: 15,
  deliverySubsidy: 50,
  paymentFeePercent: 2,
  taxRatePercent: 0,
  taxInclusive: false,
  discount: 30,
  monthlyOverhead: 100000,
  monthlyUnits: 500
};

test('unit economics separates gross profit, variable fees, tax, overhead and break-even', () => {
  const result = calculateUnitEconomics(completeScenario);

  assert.equal(result.available, true);
  assert.deepEqual(result.metrics, {
    customerCharge: 970,
    netSales: 970,
    outputTax: 0,
    landedCost: 600,
    grossProfit: 370,
    grossMarginPercent: 38.1,
    packagingCost: 15,
    deliverySubsidy: 50,
    paymentFee: 19.4,
    contributionProfit: 285.6,
    contributionMarginPercent: 29.4,
    monthlyOverhead: 100000,
    overheadPerUnit: 200,
    operatingProfitPerUnit: 85.6,
    marketingBudgetPerUnit: 0,
    monthlyMarketingBudget: 0,
    breakEvenUnits: 351,
    monthlyContributionAtExpectedVolume: 142800,
    monthlyOperatingProfitAtExpectedVolume: 42800
  });
});

test('tax-inclusive prices remove output tax before computing profit', () => {
  const result = calculateUnitEconomics({
    ...completeScenario,
    sellPrice: 1160,
    discount: 0,
    taxRatePercent: 16,
    taxInclusive: true,
    paymentFeePercent: 0
  });

  assert.equal(result.metrics.netSales, 1000);
  assert.equal(result.metrics.outputTax, 160);
  assert.equal(result.metrics.customerCharge, 1160);
});

test('promotion discount can be allocated to marketing without double-counting it', () => {
  const ordinaryPrice = calculateUnitEconomics(completeScenario);
  const promotion = calculateUnitEconomics({
    ...completeScenario,
    countDiscountAsMarketing: true
  });

  assert.equal(promotion.metrics.marketingBudgetPerUnit, 30);
  assert.equal(promotion.metrics.monthlyMarketingBudget, 15000);
  assert.equal(promotion.metrics.monthlyOperatingProfitAtExpectedVolume, ordinaryPrice.metrics.monthlyOperatingProfitAtExpectedVolume);
});

test('marketing allocation is capped at the listed selling price', () => {
  const result = calculateUnitEconomics({
    ...completeScenario,
    discount: 1500,
    countDiscountAsMarketing: true
  });

  assert.equal(result.metrics.customerCharge, 0);
  assert.equal(result.metrics.marketingBudgetPerUnit, completeScenario.sellPrice);
});

test('changing the proposed price updates projected operating profit', () => {
  const currentPrice = calculateUnitEconomics(completeScenario);
  const higherPrice = calculateUnitEconomics({
    ...completeScenario,
    sellPrice: 1100
  });

  assert.equal(higherPrice.metrics.monthlyOperatingProfitAtExpectedVolume, 91800);
  assert.ok(higherPrice.metrics.monthlyOperatingProfitAtExpectedVolume > currentPrice.metrics.monthlyOperatingProfitAtExpectedVolume);
});

test('incomplete cost assumptions never return a success-shaped profit estimate', () => {
  const result = calculateUnitEconomics({ ...completeScenario, landedCost: null });

  assert.equal(result.available, false);
  assert.deepEqual(result.missing, ['Landed cost']);
  assert.equal(result.metrics, null);
});

test('sales forecast uses observed monthly range without inventing probabilities', () => {
  const result = summarizeMonthlySalesForecast([
    { month: '2026-09', units: 10 },
    { month: '2026-10', units: 20 },
    { month: '2026-11', units: 30 }
  ], 50);

  assert.equal(result.available, true);
  assert.deepEqual(result.low, { units: 10, contribution: 500 });
  assert.deepEqual(result.base, { units: 20, contribution: 1000 });
  assert.deepEqual(result.high, { units: 30, contribution: 1500 });
  assert.match(result.basis, /not a probability/);
});

test('sales forecast is withheld until at least three complete months exist', () => {
  const result = summarizeMonthlySalesForecast([
    { month: '2026-11', units: 20 },
    { month: '2026-12', units: 18 }
  ], 50);

  assert.equal(result.available, false);
});

test('journal report computes returns, cost of goods and operating expenses', () => {
  const result = summarizeFinanceJournal([
    { account_code: 'SALES_REVENUE', debit: 0, credit: 1000 },
    { account_code: 'SALES_RETURNS', debit: 100, credit: 0 },
    { account_code: 'COST_OF_GOODS_SOLD', debit: 400, credit: 0 },
    { account_code: 'EXPENSE_RENT', debit: 200, credit: 0 },
    { account_code: 'PAYMENT_GATEWAY_FEES', debit: 20, credit: 0 }
  ]);

  assert.deepEqual(result, {
    revenue: 1000,
    returns: 100,
    netRevenue: 900,
    costsComplete: true,
    costOfGoods: 400,
    grossProfit: 500,
    operatingExpenses: 220,
    operatingProfit: 280,
    netMarginPercent: 31.1
  });
});
