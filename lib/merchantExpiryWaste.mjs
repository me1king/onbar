export function getExpiryStatus(expiryAt, today) {
  if (!expiryAt || expiryAt > today) return 'approaching';
  if (expiryAt < today) return 'expired';
  return 'expires_today';
}

export function calculateSuggestedPrice(price, markdownPercent) {
  const parsedPrice = Number(price);
  const parsedPercent = Number(markdownPercent);
  if (!Number.isFinite(parsedPrice) || parsedPrice <= 0
    || !Number.isFinite(parsedPercent) || parsedPercent <= 0 || parsedPercent > 90) {
    return null;
  }
  return Math.round(parsedPrice * (1 - parsedPercent / 100) * 100) / 100;
}

export function calculateCostSafeMarkdown(price, costPrice, requestedMarkdownPercent = 10) {
  const parsedPrice = Number(price);
  const parsedCost = Number(costPrice);
  const requestedPercent = Number(requestedMarkdownPercent);
  if (!Number.isFinite(parsedPrice) || parsedPrice <= 0
    || !Number.isFinite(parsedCost) || parsedCost <= 0
    || !Number.isFinite(requestedPercent) || requestedPercent <= 0 || requestedPercent > 90) {
    return null;
  }

  const minimumPrice = Math.ceil(parsedCost * 100) / 100;
  if (minimumPrice >= parsedPrice) return null;
  const maximumMarkdownPercent = Math.min(
    90,
    Math.floor((1 - minimumPrice / parsedPrice) * 100 * 100) / 100
  );
  const markdownPercent = Math.min(requestedPercent, maximumMarkdownPercent);
  const suggestedPrice = Math.max(
    minimumPrice,
    Math.round(parsedPrice * (1 - markdownPercent / 100) * 100) / 100
  );
  return { suggestedPrice, markdownPercent, maximumMarkdownPercent };
}

export function buildMerchantExpiryLots({
  batches = [],
  movements = [],
  holds = [],
  products = [],
  stockSummaries = [],
  today,
  windowEnd
}) {
  const movementTotals = new Map();
  for (const movement of movements) {
    movementTotals.set(
      movement.batch_id,
      (movementTotals.get(movement.batch_id) || 0) + Number(movement.quantity_delta || 0)
    );
  }
  const heldBatchIds = new Set(holds
    .filter(hold => hold.released_at === null)
    .map(hold => hold.batch_id));
  const productById = new Map(products.map(product => [String(product.id), product]));
  const summaryByProduct = new Map(stockSummaries.map(summary => [
    `${summary.application_id}:${summary.product_id}`,
    Math.max(0, Number(summary.available_quantity) || 0)
  ]));

  return batches.flatMap(batch => {
    const onHand = Math.max(0, movementTotals.get(batch.id) || 0);
    if (!batch.expiry_at || batch.expiry_at > windowEnd || onHand <= 0) return [];
    const onHold = heldBatchIds.has(batch.id);
    return [{
      ...batch,
      product: productById.get(String(batch.product_id)) || null,
      on_hand_quantity: onHand,
      available_quantity: onHold ? 0 : onHand,
      on_hold: onHold,
      expiry_status: getExpiryStatus(batch.expiry_at, today),
      product_available_quantity: summaryByProduct.get(`${batch.application_id}:${batch.product_id}`) || 0
    }];
  }).sort((left, right) => left.expiry_at.localeCompare(right.expiry_at)
    || String(left.lot_code).localeCompare(String(right.lot_code)));
}
