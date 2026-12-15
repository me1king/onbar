const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function parseBusinessStockTransfer(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const { sourceApplicationId, destinationApplicationId, productId, quantity } = body;
  if (typeof sourceApplicationId !== 'string' || !uuidPattern.test(sourceApplicationId)
    || typeof destinationApplicationId !== 'string' || !uuidPattern.test(destinationApplicationId)
    || sourceApplicationId === destinationApplicationId
    || !Number.isSafeInteger(productId) || productId < 1
    || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1_000_000) return null;
  return { sourceApplicationId, destinationApplicationId, productId, quantity };
}

export function parseBusinessControlRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const { controlType, productId, value } = body;
  if (!['shared_price', 'stock_target'].includes(controlType)
    || !Number.isSafeInteger(productId) || productId < 1
    || typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  if (controlType === 'shared_price'
    && (value > 10_000_000 || Math.round(value * 100) !== value * 100)) return null;
  if (controlType === 'stock_target'
    && (!Number.isSafeInteger(value) || value > 1_000_000)) return null;
  return { controlType, productId, value };
}

export function parseBusinessControlDecision(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  if (typeof body.requestId !== 'string' || !uuidPattern.test(body.requestId)
    || !['approve', 'reject'].includes(body.decision)) return null;
  return { requestId: body.requestId, decision: body.decision };
}
