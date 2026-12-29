export function calculateTagTreatDiscount(itemSubtotal, campaign) {
  const subtotal = Number(itemSubtotal);
  const minimum = Number(campaign.minimum_order_ksh);
  const percent = Number(campaign.reward_percent);
  const cap = Number(campaign.reward_cap_ksh);
  if (
    !Number.isSafeInteger(subtotal)
    || !Number.isSafeInteger(minimum)
    || !Number.isSafeInteger(percent)
    || !Number.isSafeInteger(cap)
    || subtotal < minimum
    || minimum <= 0
    || percent <= 0
    || percent > 100
    || cap <= 0
  ) {
    return 0;
  }
  return Math.min(Math.floor(subtotal * percent / 100), cap);
}
