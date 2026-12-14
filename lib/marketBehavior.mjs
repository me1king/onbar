const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isMarketBehaviorUuid(value) {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

export function parseMarketVisitStart(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || body.action !== 'start'
    || !isMarketBehaviorUuid(body.visitKey)
    || !isMarketBehaviorUuid(body.productId)
    || !isMarketBehaviorUuid(body.variantId)
    || typeof body.merchantSlug !== 'string'
    || body.merchantSlug.length > 100
    || !SLUG_PATTERN.test(body.merchantSlug)) {
    return null;
  }
  return {
    action: 'start',
    visitKey: body.visitKey,
    productId: body.productId,
    variantId: body.variantId,
    merchantSlug: body.merchantSlug
  };
}

export function parseMarketVisitFinish(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || body.action !== 'finish'
    || !isMarketBehaviorUuid(body.visitKey)
    || !isMarketBehaviorUuid(body.productId)
    || !isMarketBehaviorUuid(body.variantId)
    || typeof body.merchantSlug !== 'string'
    || body.merchantSlug.length > 100
    || !SLUG_PATTERN.test(body.merchantSlug)
    || !Number.isInteger(body.maxScrollPercent)
    || body.maxScrollPercent < 0
    || body.maxScrollPercent > 100
    || !Number.isInteger(body.activeTimeMs)
    || body.activeTimeMs < 0
    || body.activeTimeMs > 600000) {
    return null;
  }
  return {
    action: 'finish',
    visitKey: body.visitKey,
    productId: body.productId,
    variantId: body.variantId,
    merchantSlug: body.merchantSlug,
    maxScrollPercent: body.maxScrollPercent,
    activeTimeMs: body.activeTimeMs
  };
}
