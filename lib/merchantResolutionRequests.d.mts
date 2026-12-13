export function validateMerchantResolutionRequest(input: {
  category: string;
  requestedResolution: string;
  orderId: number | null;
  orderItemId: number | null;
  replacementProductId: number | null;
  batchId: string | null;
}): string | null;

export function describeMerchantResolutionRequest(input: {
  itemId: number;
  resolution: string;
  replacementProductId: number | null;
  replacementName: string;
}): string;
