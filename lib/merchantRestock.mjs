export function calculateRestockRecommendations({ products, stock, thresholds, sales, windowDays = 30 }) {
  const stockByProduct = new Map(stock.map(row => [Number(row.productId), Math.max(0, Number(row.available) || 0)]));
  const thresholdByProduct = new Map(thresholds.map(row => [Number(row.productId), Math.max(0, Number(row.threshold) || 0)]));
  const salesByProduct = new Map(sales.map(row => [Number(row.productId), Math.max(0, Number(row.quantity) || 0)]));

  return products.flatMap(product => {
    const productId = Number(product.id);
    const available = stockByProduct.get(productId) || 0;
    const threshold = thresholdByProduct.get(productId) || 0;
    if (threshold < 1 || available > threshold) return [];
    const soldUnits30d = salesByProduct.get(productId) || 0;
    const targetStock = Math.max(threshold * 2, Math.ceil(soldUnits30d / windowDays * 14));
    return [{
      productId,
      name: product.name,
      available,
      threshold,
      soldUnits30d,
      suggestedUnits: Math.max(0, targetStock - available)
    }];
  }).sort((left, right) => left.available - right.available || right.soldUnits30d - left.soldUnits30d);
}
