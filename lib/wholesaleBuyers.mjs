export function isWholesaleUuid(value) {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function readUniqueItems(value, maxItems, readItem) {
  if (!Array.isArray(value) || value.length < 1 || value.length > maxItems) return null;
  const seen = new Set();
  const items = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)
      || !isWholesaleUuid(raw.productId) || !isWholesaleUuid(raw.variantId)
      || seen.has(raw.variantId)) return null;
    const item = readItem(raw);
    if (!item) return null;
    seen.add(raw.variantId);
    items.push(item);
  }
  return items;
}

export function normalizeWholesalePriceListItems(value) {
  return readUniqueItems(value, 200, (raw) => {
    const priceMinor = Number(raw.priceMinor);
    const minimumOrderQuantity = Number(raw.minimumOrderQuantity);
    if (!Number.isSafeInteger(priceMinor) || priceMinor < 1 || priceMinor > 1_000_000_000_000
      || !Number.isSafeInteger(minimumOrderQuantity) || minimumOrderQuantity < 1 || minimumOrderQuantity > 100_000) {
      return null;
    }
    return {
      productId: raw.productId,
      variantId: raw.variantId,
      priceMinor,
      minimumOrderQuantity
    };
  });
}

export function normalizeWholesaleQuoteItems(value) {
  return readUniqueItems(value, 100, (raw) => {
    const quantity = Number(raw.quantity);
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100_000) return null;
    return { productId: raw.productId, variantId: raw.variantId, quantity };
  });
}

export function normalizeWholesaleBuyerDetails(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const businessName = typeof value.businessName === 'string' ? value.businessName.trim() : '';
  const contactName = typeof value.contactName === 'string' ? value.contactName.trim() : '';
  if (businessName.length < 2 || businessName.length > 160
    || contactName.length < 2 || contactName.length > 160) return null;
  return { businessName, contactName };
}
