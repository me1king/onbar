export function getBuyTwoGetOneFreeQuantity(quantity: number) {
  return Number.isSafeInteger(quantity) && quantity > 0 ? Math.floor(quantity / 3) : 0;
}

export function getBuyTwoGetOneOffer(quantity: number, unitPrice: number) {
  if (!Number.isSafeInteger(quantity) || quantity < 0 || !Number.isFinite(unitPrice) || unitPrice < 0) {
    return null;
  }

  const unitsToAdd = quantity % 3 === 0 ? 3 : 3 - quantity % 3;
  const freeUnitsToAdd = Math.floor((quantity + unitsToAdd) / 3) - Math.floor(quantity / 3);
  return {
    unitsToAdd,
    freeUnitsToAdd,
    extraCost: (unitsToAdd - freeUnitsToAdd) * unitPrice
  };
}
