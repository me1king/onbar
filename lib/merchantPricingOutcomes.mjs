export function buildMerchantPricingOutcomes(enrollments, paidInvoices) {
  const groups = new Map();
  const enrollmentGroups = new Map();

  for (const enrollment of enrollments) {
    const terms = {
      plan: enrollment.plan,
      monthlyFeeKes: Number(enrollment.monthly_fee_kes),
      onboardingFeeKes: Number(enrollment.onboarding_fee_kes),
      monthlyDiscountPercent: Number(enrollment.monthly_discount_percent),
      trialDays: Number(enrollment.trial_days)
    };
    const key = JSON.stringify(Object.values(terms));
    const group = groups.get(key) || {
      ...terms,
      offerCount: 0,
      acceptedCount: 0,
      statuses: {},
      paidEnrollmentIds: new Set(),
      paidInvoiceCount: 0,
      paidRevenueKes: 0
    };
    group.offerCount += 1;
    group.statuses[enrollment.status] = (group.statuses[enrollment.status] || 0) + 1;
    if (enrollment.merchant_accepted_at) group.acceptedCount += 1;
    groups.set(key, group);
    enrollmentGroups.set(enrollment.id, key);
  }

  for (const invoice of paidInvoices) {
    const group = groups.get(enrollmentGroups.get(invoice.enrollment_id));
    if (!group) continue;
    group.paidEnrollmentIds.add(invoice.enrollment_id);
    group.paidInvoiceCount += 1;
    group.paidRevenueKes += Number(invoice.amount_kes);
  }

  return [...groups.values()].map(({ paidEnrollmentIds, ...group }) => ({
    ...group,
    paidEnrollmentCount: paidEnrollmentIds.size
  })).sort((left, right) => left.plan.localeCompare(right.plan)
    || left.monthlyFeeKes - right.monthlyFeeKes
    || left.onboardingFeeKes - right.onboardingFeeKes);
}
