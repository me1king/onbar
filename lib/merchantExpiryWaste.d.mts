export type MerchantExpiryStatus = 'approaching' | 'expires_today' | 'expired';

export function getExpiryStatus(expiryAt: string | null, today: string): MerchantExpiryStatus;
export function calculateSuggestedPrice(price: number | string, markdownPercent: number | string): number | null;
export function calculateCostSafeMarkdown(
  price: number | string | null,
  costPrice: number | string | null,
  requestedMarkdownPercent?: number | string
): { suggestedPrice: number; markdownPercent: number; maximumMarkdownPercent: number } | null;
export function buildMerchantExpiryLots(options: {
  batches?: Array<Record<string, any>>;
  movements?: Array<Record<string, any>>;
  holds?: Array<Record<string, any>>;
  products?: Array<Record<string, any>>;
  stockSummaries?: Array<Record<string, any>>;
  today: string;
  windowEnd: string;
}): Array<Record<string, any>>;
