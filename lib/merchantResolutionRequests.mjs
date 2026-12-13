const eligibleCategories = new Set(['missing_item', 'wrong_item']);
const allowedResolutions = new Set(['refund', 'replacement', 'customer_choice']);

export function validateMerchantResolutionRequest({
  category,
  requestedResolution,
  orderId,
  orderItemId,
  replacementProductId,
  batchId
}) {
  if (!requestedResolution) {
    return orderItemId !== null || replacementProductId !== null
      ? 'Choose a resolution type before adding item or replacement details.'
      : null;
  }
  if (!eligibleCategories.has(category)
    || !allowedResolutions.has(requestedResolution)
    || !Number.isSafeInteger(orderId)
    || !Number.isSafeInteger(orderItemId)
    || batchId !== null) {
    return 'Choose a missing or wrong item from an order before requesting a resolution.';
  }
  if (requestedResolution === 'replacement' && !Number.isSafeInteger(replacementProductId)) {
    return 'Choose an in-stock replacement product.';
  }
  if (requestedResolution !== 'replacement' && replacementProductId !== null) {
    return 'A replacement product is only valid for a replacement request.';
  }
  return null;
}

export function describeMerchantResolutionRequest({ itemId, resolution, replacementProductId, replacementName }) {
  const resolutionText = resolution === 'replacement'
    ? `Replacement suggested: ${replacementName} (catalog product #${replacementProductId}; stock checked when submitted, not reserved).`
    : resolution === 'refund'
      ? 'Refund requested for this item; no refund has been issued.'
      : 'Please contact the customer to agree on a replacement or refund.';
  return `Merchant resolution request for order item #${itemId}: ${resolutionText}`;
}
