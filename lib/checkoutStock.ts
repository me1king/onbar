export function aggregateRequestedQuantities(
  items: Array<{ productId: number; size: string; quantity: number }>
) {
  const requestedQuantities = new Map<string, number>();
  for (const item of items) {
    const stockKey = `${item.productId}:${item.size}`;
    requestedQuantities.set(stockKey, (requestedQuantities.get(stockKey) || 0) + item.quantity);
  }
  return requestedQuantities;
}
