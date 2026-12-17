export function buildMerchantRevenueForecast({
  currentMrrKes,
  currentMerchantCount,
  newMerchantsPerMonth,
  churnRatePercent,
  planPrices,
  months = 12
}) {
  if (!Number.isFinite(currentMrrKes) || currentMrrKes < 0
    || !Number.isSafeInteger(currentMerchantCount) || currentMerchantCount < 0) {
    throw new RangeError('Current merchant revenue and count must be non-negative.');
  }
  if (!Number.isFinite(churnRatePercent) || churnRatePercent < 0 || churnRatePercent > 50) {
    throw new RangeError('Monthly churn must be between 0 and 50 percent.');
  }
  if (!Number.isSafeInteger(months) || months < 1 || months > 36) {
    throw new RangeError('Forecast length must be between 1 and 36 months.');
  }

  const planIds = Object.keys(planPrices);
  for (const planId of planIds) {
    const monthlyAdds = newMerchantsPerMonth[planId] ?? 0;
    const monthlyPrice = planPrices[planId];
    if (!Number.isSafeInteger(monthlyAdds) || monthlyAdds < 0 || monthlyAdds > 10000) {
      throw new RangeError(`Monthly additions for ${planId} must be a whole number between 0 and 10,000.`);
    }
    if (!Number.isFinite(monthlyPrice) || monthlyPrice < 0) {
      throw new RangeError(`The monthly price for ${planId} is invalid.`);
    }
  }

  const retention = 1 - churnRatePercent / 100;
  const rows = [];
  for (let month = 1; month <= months; month += 1) {
    const retainedExistingMrr = currentMrrKes * retention ** month;
    const retainedExistingMerchants = currentMerchantCount * retention ** month;
    let projectedNewMrr = 0;
    let projectedNewMerchants = 0;
    for (const planId of planIds) {
      const newCountEachMonth = newMerchantsPerMonth[planId] ?? 0;
      const monthlyPlanMrr = newCountEachMonth * planPrices[planId];
      for (let cohortMonth = 1; cohortMonth <= month; cohortMonth += 1) {
        const cohortRetention = retention ** (month - cohortMonth);
        projectedNewMrr += monthlyPlanMrr * cohortRetention;
        projectedNewMerchants += newCountEachMonth * cohortRetention;
      }
    }
    rows.push({
      month,
      existingMrrKes: Math.round(retainedExistingMrr),
      projectedNewMrrKes: Math.round(projectedNewMrr),
      totalMrrKes: Math.round(retainedExistingMrr + projectedNewMrr),
      expectedActiveMerchants: Math.round(retainedExistingMerchants + projectedNewMerchants),
      newMerchantsThisMonth: Object.values(newMerchantsPerMonth).reduce((sum, count) => sum + count, 0)
    });
  }
  return rows;
}
