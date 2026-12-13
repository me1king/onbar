export function isWholesaleUuid(value: unknown): value is string;

export type WholesalePriceListItemInput = {
  productId: string;
  variantId: string;
  priceMinor: number;
  minimumOrderQuantity: number;
};

export type WholesaleQuoteItemInput = {
  productId: string;
  variantId: string;
  quantity: number;
};

export function normalizeWholesalePriceListItems(value: unknown): WholesalePriceListItemInput[] | null;
export function normalizeWholesaleQuoteItems(value: unknown): WholesaleQuoteItemInput[] | null;
export function normalizeWholesaleBuyerDetails(value: unknown): { businessName: string; contactName: string } | null;
