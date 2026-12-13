export function getUnavailableReorderItems(orderLines, products) {
  const productById = new Map(products.map(product => [Number(product.id), product]));
  const unavailable = new Set();
  const requestedByVariant = new Map();

  for (const line of orderLines) {
    const product = productById.get(Number(line.product_id));
    const name = product?.name || line.product_name_snapshot || `Product ${line.product_id}`;
    if (!product
      || product.status !== 'Live'
      || product.hide_product === true
      || ((product.is_bite || product.is_snack) && product.is_available_now === false)) {
      unavailable.add(name);
      continue;
    }

    const quantity = Number(line.quantity);
    const size = line.size?.trim() || 'Standard';
    const stock = Number(product.variant_stock?.[size] ?? product.stock ?? 0);
    if (!Number.isSafeInteger(quantity) || quantity < 1 || !Number.isFinite(stock) || stock < 0) {
      unavailable.add(name);
      continue;
    }
    const key = `${product.id}:${size}`;
    requestedByVariant.set(key, (requestedByVariant.get(key) || 0) + quantity);
  }

  for (const [key, quantity] of requestedByVariant) {
    const [productId, size] = key.split(':');
    const product = productById.get(Number(productId));
    const stock = Number(product?.variant_stock?.[size] ?? product?.stock ?? 0);
    if (!product || stock < quantity) unavailable.add(product?.name || `Product ${productId}`);
  }

  return [...unavailable];
}
