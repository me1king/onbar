export interface AlcoholProductCandidate {
  name?: string | null;
  category?: string | null;
  sub_category?: string | null;
  is_bite?: boolean | null;
  is_snack?: boolean | null;
}

const alcoholProductTerms = /\b(alcohol|liquor|wine|beer|whisk(?:e)?y|bourbon|vodka|gin|rum|tequila|brandy|cognac|champagne|liqueur|vermouth|schnapps|spirits?|cider|sake|alcopop|hard seltzer)\b/i;

export function isAlcoholProduct(product: AlcoholProductCandidate) {
  if (product.is_bite === true || product.is_snack === true) return false;
  return alcoholProductTerms.test([
    product.name,
    product.category,
    product.sub_category
  ].filter(Boolean).join(' '));
}
