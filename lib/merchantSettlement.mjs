const roundKsh = amount => Math.round((amount + Number.EPSILON) * 100) / 100;

function isMoney(value, { allowNegative = false } = {}) {
  return typeof value === 'number'
    && Number.isFinite(value)
    && Math.abs(value) <= 100_000_000
    && (allowNegative || value >= 0)
    && Math.abs(value * 100 - Math.round(value * 100)) < 1e-7;
}

export function calculateMerchantSettlement(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'Settlement amounts are required.' };
  }
  const {
    grossSalesKsh,
    commissionKsh,
    allocatedRefundsKsh,
    allocatedGatewayFeesKsh,
    adjustmentKsh
  } = input;
  if (!isMoney(grossSalesKsh) || grossSalesKsh <= 0
    || !isMoney(commissionKsh)
    || !isMoney(allocatedRefundsKsh)
    || !isMoney(allocatedGatewayFeesKsh)
    || !isMoney(adjustmentKsh, { allowNegative: true })) {
    return { ok: false, error: 'Enter valid KSh amounts with at most two decimal places.' };
  }
  const netAmountKsh = roundKsh(
    grossSalesKsh - commissionKsh - allocatedRefundsKsh - allocatedGatewayFeesKsh + adjustmentKsh
  );
  if (netAmountKsh <= 0 || netAmountKsh > 100_000_000) {
    return { ok: false, error: 'The calculated settlement must be positive and within the supported KSh range.' };
  }
  return {
    ok: true,
    grossSalesKsh: roundKsh(grossSalesKsh),
    commissionKsh: roundKsh(commissionKsh),
    allocatedRefundsKsh: roundKsh(allocatedRefundsKsh),
    allocatedGatewayFeesKsh: roundKsh(allocatedGatewayFeesKsh),
    adjustmentKsh: roundKsh(adjustmentKsh),
    netAmountKsh
  };
}
