/**
 * @param {Array<{
 *   id: number;
 *   is_featured?: boolean | null;
 *   created_at?: string | null;
 * }>} products
 * @param {Array<{
 *   product_id: number | string | null;
 *   quantity: number | string | null;
 * }>} orderItems
 */
export function rankPopularCatalogProducts(products, orderItems) {
  const unitsSoldByProduct = new Map();
  for (const item of orderItems) {
    const productId = Number(item.product_id);
    const quantity = Number(item.quantity);
    if (!Number.isSafeInteger(productId) || productId < 1
      || !Number.isSafeInteger(quantity) || quantity < 1) continue;
    unitsSoldByProduct.set(productId, (unitsSoldByProduct.get(productId) || 0) + quantity);
  }

  const createdAt = value => {
    const timestamp = Date.parse(value || '');
    return Number.isFinite(timestamp) ? timestamp : 0;
  };

  return [...products].sort((left, right) =>
    (unitsSoldByProduct.get(right.id) || 0) - (unitsSoldByProduct.get(left.id) || 0)
    || Number(right.is_featured === true) - Number(left.is_featured === true)
    || createdAt(right.created_at) - createdAt(left.created_at)
  );
}
