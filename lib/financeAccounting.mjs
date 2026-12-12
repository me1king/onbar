const MONEY_TOLERANCE = 0.005;

function isNonNegative(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

export function calculateUnitEconomics(input) {
  const required = [
    ['sellPrice', 'Selling price'],
    ['landedCost', 'Landed cost'],
    ['packagingCost', 'Packaging cost'],
    ['deliverySubsidy', 'Delivery subsidy'],
    ['paymentFeePercent', 'Payment fee rate'],
    ['taxRatePercent', 'Sales tax rate'],
    ['discount', 'Discount'],
    ['monthlyOverhead', 'Monthly overhead'],
    ['monthlyUnits', 'Expected monthly units']
  ];
  const missing = required
    .filter(([key]) => !isNonNegative(input[key]))
    .map(([, label]) => label);
  if (typeof input.taxInclusive !== 'boolean') missing.push('Tax-inclusive pricing setting');
  if (!Number.isInteger(input.monthlyUnits) || input.monthlyUnits < 1) {
    if (!missing.includes('Expected monthly units')) missing.push('Expected monthly units');
  }
  if (missing.length) return { available: false, missing, metrics: null };
  if (input.sellPrice <= 0) {
    return { available: false, missing: ['Selling price must be greater than zero'], metrics: null };
  }

  const discountedPrice = Math.max(0, input.sellPrice - input.discount);
  const taxRate = input.taxRatePercent / 100;
  const netSales = input.taxInclusive
    ? discountedPrice / (1 + taxRate)
    : discountedPrice;
  const outputTax = input.taxInclusive
    ? discountedPrice - netSales
    : discountedPrice * taxRate;
  const customerCharge = discountedPrice + (input.taxInclusive ? 0 : outputTax);
  const paymentFee = customerCharge * input.paymentFeePercent / 100;
  const grossProfit = netSales - input.landedCost;
  const contributionProfit = grossProfit - input.packagingCost - input.deliverySubsidy - paymentFee;
  const overheadPerUnit = input.monthlyOverhead / input.monthlyUnits;
  const operatingProfitPerUnit = contributionProfit - overheadPerUnit;
  const marketingBudgetPerUnit = input.countDiscountAsMarketing === true
    ? input.sellPrice - discountedPrice
    : 0;

  return {
    available: true,
    missing: [],
    metrics: {
      customerCharge: roundMoney(customerCharge),
      netSales: roundMoney(netSales),
      outputTax: roundMoney(outputTax),
      landedCost: roundMoney(input.landedCost),
      grossProfit: roundMoney(grossProfit),
      grossMarginPercent: netSales > 0 ? roundPercent(grossProfit / netSales * 100) : null,
      packagingCost: roundMoney(input.packagingCost),
      deliverySubsidy: roundMoney(input.deliverySubsidy),
      paymentFee: roundMoney(paymentFee),
      contributionProfit: roundMoney(contributionProfit),
      contributionMarginPercent: netSales > 0 ? roundPercent(contributionProfit / netSales * 100) : null,
      monthlyOverhead: roundMoney(input.monthlyOverhead),
      overheadPerUnit: roundMoney(overheadPerUnit),
      operatingProfitPerUnit: roundMoney(operatingProfitPerUnit),
      marketingBudgetPerUnit: roundMoney(marketingBudgetPerUnit),
      monthlyMarketingBudget: roundMoney(marketingBudgetPerUnit * input.monthlyUnits),
      breakEvenUnits: contributionProfit > MONEY_TOLERANCE
        ? Math.ceil(input.monthlyOverhead / contributionProfit)
        : null,
      monthlyContributionAtExpectedVolume: roundMoney(contributionProfit * input.monthlyUnits),
      monthlyOperatingProfitAtExpectedVolume: roundMoney(operatingProfitPerUnit * input.monthlyUnits)
    }
  };
}

export function summarizeMonthlySalesForecast(months, contributionPerUnit) {
  if (!Array.isArray(months) || months.length < 3
    || typeof contributionPerUnit !== 'number' || !Number.isFinite(contributionPerUnit)) {
    return { available: false, reason: 'At least 3 complete months of sales history and a complete cost model are required.' };
  }
  if (months.some(month => !Number.isInteger(month.units) || month.units < 0)) {
    return { available: false, reason: 'Sales history contains invalid monthly quantities.' };
  }

  const quantities = months.map(month => month.units);
  const averageUnits = quantities.reduce((total, units) => total + units, 0) / quantities.length;
  const lowUnits = Math.min(...quantities);
  const highUnits = Math.max(...quantities);
  return {
    available: true,
    basis: `Observed monthly sales range across ${months.length} complete months; not a probability or guaranteed forecast.`,
    months,
    low: {
      units: lowUnits,
      contribution: roundMoney(lowUnits * contributionPerUnit)
    },
    base: {
      units: Math.round(averageUnits),
      contribution: roundMoney(averageUnits * contributionPerUnit)
    },
    high: {
      units: highUnits,
      contribution: roundMoney(highUnits * contributionPerUnit)
    }
  };
}

export function summarizeFinanceJournal(lines) {
  const totals = new Map();
  const incompleteCostTransactions = new Set();
  for (const line of lines || []) {
    const account = String(line.account_code || '');
    const debit = Number(line.debit) || 0;
    const credit = Number(line.credit) || 0;
    if (!account || debit < 0 || credit < 0) continue;
    const accountTotal = totals.get(account) || { debit: 0, credit: 0 };
    accountTotal.debit += debit;
    accountTotal.credit += credit;
    totals.set(account, accountTotal);
    if (
      line.transaction?.reference_type === 'ORDER'
      && line.transaction?.metadata?.cost_model_complete !== true
    ) {
      incompleteCostTransactions.add(line.transaction.reference_id);
    }
  }

  const value = (account) => {
    const total = totals.get(account) || { debit: 0, credit: 0 };
    return total.credit - total.debit;
  };
  const costsComplete = incompleteCostTransactions.size === 0;
  const revenue = value('SALES_REVENUE');
  const returns = -value('SALES_RETURNS');
  const costOfGoods = -value('COST_OF_GOODS_SOLD');
  const expenses = [...totals.entries()]
    .filter(([account]) => account.startsWith('EXPENSE_') || account === 'PAYMENT_GATEWAY_FEES')
    .reduce((sum, [, total]) => sum + total.debit - total.credit, 0);
  const netRevenue = revenue - returns;
  const grossProfit = netRevenue - costOfGoods;

  return {
    revenue: roundMoney(revenue),
    returns: roundMoney(returns),
    netRevenue: roundMoney(netRevenue),
    costsComplete,
    costOfGoods: costsComplete ? roundMoney(costOfGoods) : null,
    grossProfit: costsComplete ? roundMoney(grossProfit) : null,
    operatingExpenses: roundMoney(expenses),
    operatingProfit: costsComplete ? roundMoney(grossProfit - expenses) : null,
    netMarginPercent: costsComplete && netRevenue > 0 ? roundPercent((grossProfit - expenses) / netRevenue * 100) : null
  };
}

export function roundMoney(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function roundPercent(value) {
  return Math.round((value + Number.EPSILON) * 10) / 10;
}
