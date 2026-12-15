export function calculateMerchantGrossProfit(lines) {
  const totals = lines.reduce((result, line) => {
    const quantity = Math.max(0, Number(line.quantity) || 0);
    const revenue = Math.max(0, Number(line.revenue) || 0);
    const unitCost = Number(line.unitCost);
    result.revenueKsh += revenue;
    if (Number.isFinite(unitCost) && unitCost > 0) {
      result.knownCostKsh += unitCost * quantity;
      result.costedUnits += quantity;
    } else {
      result.missingCostUnits += quantity;
    }
    return result;
  }, { revenueKsh: 0, knownCostKsh: 0, costedUnits: 0, missingCostUnits: 0 });

  const complete = totals.missingCostUnits === 0 && totals.costedUnits > 0;
  return {
    revenueKsh: Math.round(totals.revenueKsh * 100) / 100,
    knownCostKsh: Math.round(totals.knownCostKsh * 100) / 100,
    grossProfitKsh: complete
      ? Math.round((totals.revenueKsh - totals.knownCostKsh) * 100) / 100
      : null,
    costedUnits: totals.costedUnits,
    missingCostUnits: totals.missingCostUnits,
    costCoveragePercent: totals.costedUnits + totals.missingCostUnits > 0
      ? Math.round(totals.costedUnits / (totals.costedUnits + totals.missingCostUnits) * 100)
      : null
  };
}

export function calculateMerchantOperatingProfit(lines, operatingExpensesKsh) {
  const grossProfit = calculateMerchantGrossProfit(lines);
  const expenses = Number(operatingExpensesKsh);
  const validExpenses = Number.isFinite(expenses) && expenses >= 0;
  return {
    ...grossProfit,
    operatingExpensesKsh: validExpenses ? Math.round(expenses * 100) / 100 : null,
    operatingProfitEstimateKsh: validExpenses && grossProfit.grossProfitKsh !== null
      ? Math.round((grossProfit.grossProfitKsh - expenses) * 100) / 100
      : null
  };
}
