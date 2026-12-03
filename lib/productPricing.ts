type BeverageSpecsWithVariantPrices = {
  variant_prices?: Record<string, number> | null;
} | null | undefined;

export function getStoredVariantPrices(
  variantPrices: Record<string, number> | null | undefined,
  beverageSpecs: BeverageSpecsWithVariantPrices
) {
  return variantPrices ?? beverageSpecs?.variant_prices ?? undefined;
}

export function getVariantPrice(
  price: number,
  variantPrices: Record<string, number> | null | undefined,
  variant: string
) {
  const variantPrice = variantPrices?.[variant];
  return typeof variantPrice === 'number' && Number.isFinite(variantPrice) && variantPrice >= 0
    ? variantPrice
    : price;
}

export function getStartingPrice(
  price: number,
  variantPrices: Record<string, number> | null | undefined,
  variants: string[] | null | undefined
) {
  const basePrice = Number.isFinite(price) && price > 0 ? price : 0;
  const prices = (variants || [])
    .map(variant => getVariantPrice(price, variantPrices, variant))
    .filter(variantPrice => Number.isFinite(variantPrice) && variantPrice > 0);
  return prices.length ? Math.min(...prices) : basePrice;
}
