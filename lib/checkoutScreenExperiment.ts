export const CHECKOUT_SCREEN_EXPERIMENT_KEY = 'checkout_screen_experiment';
export const CHECKOUT_SCREEN_ROLLOUT_OPTIONS = [1, 5, 10, 25, 50] as const;
export const CHECKOUT_SCREEN_EXPERIMENT_EVENTS = [
  'CHECKOUT_SCREEN_EXPOSURE',
  'CHECKOUT_SCREEN_FRICTION',
  'CHECKOUT_SCREEN_ORDER_CREATED',
  'CHECKOUT_SCREEN_CONVERSION'
] as const;

export type CheckoutScreenMode = 'current' | 'test' | 'new';
export type CheckoutScreenVariant = 'A' | 'B';

export interface CheckoutScreenExperimentConfig {
  experimentId: string | null;
  mode: CheckoutScreenMode;
  rolloutPercent: typeof CHECKOUT_SCREEN_ROLLOUT_OPTIONS[number];
  startedAt: string | null;
  buyTwoGetOneEnabled: boolean;
}

export interface CheckoutScreenAssignment {
  experimentId: string | null;
  variant: CheckoutScreenVariant;
  inExperiment: boolean;
}

export interface CheckoutScreenMetricEvent {
  event_name: string;
  anonymous_id: string | null;
  session_id: string | null;
  payload: Record<string, unknown> | null;
}

export interface CheckoutScreenOrderMetric {
  id: number | string;
  total_price: number | string | null;
  delivery_cost?: number | string | null;
  status: string | null;
}

export const DEFAULT_CHECKOUT_SCREEN_EXPERIMENT: CheckoutScreenExperimentConfig = {
  experimentId: null,
  mode: 'current',
  rolloutPercent: 5,
  startedAt: null,
  buyTwoGetOneEnabled: true
};

export function parseCheckoutScreenExperimentConfig(value: unknown): CheckoutScreenExperimentConfig | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (raw.mode !== 'current' && raw.mode !== 'test' && raw.mode !== 'new') return null;
  if (!CHECKOUT_SCREEN_ROLLOUT_OPTIONS.includes(raw.rolloutPercent as CheckoutScreenExperimentConfig['rolloutPercent'])) return null;
  if (raw.experimentId !== null && (typeof raw.experimentId !== 'string'
    || !/^[0-9a-f-]{36}$/i.test(raw.experimentId))) return null;
  if (raw.startedAt !== null && (typeof raw.startedAt !== 'string' || !Number.isFinite(Date.parse(raw.startedAt)))) return null;
  if (raw.buyTwoGetOneEnabled !== undefined && typeof raw.buyTwoGetOneEnabled !== 'boolean') return null;
  if (raw.mode === 'test' && (!raw.experimentId || !raw.startedAt)) return null;
  return {
    experimentId: raw.experimentId as string | null,
    mode: raw.mode,
    rolloutPercent: raw.rolloutPercent as CheckoutScreenExperimentConfig['rolloutPercent'],
    startedAt: raw.startedAt as string | null,
    buyTwoGetOneEnabled: raw.buyTwoGetOneEnabled !== false
  };
}

function bucket(value: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) % 100;
}

export function assignCheckoutScreen(
  config: CheckoutScreenExperimentConfig,
  visitorId: string,
  analyticsConsent: boolean
): CheckoutScreenAssignment {
  if (config.mode === 'new') return { experimentId: config.experimentId, variant: 'B', inExperiment: false };
  if (config.mode !== 'test' || !config.experimentId || !visitorId || !analyticsConsent) {
    return { experimentId: config.experimentId, variant: 'A', inExperiment: false };
  }
  if (bucket(`${config.experimentId}:rollout:${visitorId}`) >= config.rolloutPercent) {
    return { experimentId: config.experimentId, variant: 'A', inExperiment: false };
  }
  return {
    experimentId: config.experimentId,
    variant: bucket(`${config.experimentId}:variant:${visitorId}`) < 50 ? 'B' : 'A',
    inExperiment: true
  };
}

export function isCheckoutBuyTwoGetOneEligible(
  config: CheckoutScreenExperimentConfig,
  experimentId: string | null,
  variant: CheckoutScreenVariant,
  visitorId: string
) {
  if (config.buyTwoGetOneEnabled === false) return false;
  if (variant !== 'B') return false;
  if (config.mode === 'new') return true;
  if (config.mode !== 'test' || !config.experimentId || experimentId !== config.experimentId) return false;
  const assignment = assignCheckoutScreen(config, visitorId, true);
  return assignment.inExperiment && assignment.variant === 'B';
}

export function summarizeCheckoutScreenEvents(
  events: CheckoutScreenMetricEvent[],
  experimentId: string,
  orders: CheckoutScreenOrderMetric[] = []
) {
  const variants: Record<CheckoutScreenVariant, {
    visitors: Set<string>;
    orders: Set<string>;
    conversions: Set<string>;
    convertedVisitors: Set<string>;
    friction: Set<string>;
    frictionEvents: number;
  }> = {
    A: { visitors: new Set(), orders: new Set(), conversions: new Set(), convertedVisitors: new Set(), friction: new Set(), frictionEvents: 0 },
    B: { visitors: new Set(), orders: new Set(), conversions: new Set(), convertedVisitors: new Set(), friction: new Set(), frictionEvents: 0 }
  };

  for (const event of events) {
    const payload = event.payload || {};
    if (payload.experimentId !== experimentId || (payload.variant !== 'A' && payload.variant !== 'B')) continue;
    const variant = variants[payload.variant];
    const visitor = event.anonymous_id || event.session_id;
    if (!visitor) continue;
    variant.visitors.add(visitor);
    if (event.event_name === 'CHECKOUT_SCREEN_ORDER_CREATED') {
      variant.orders.add(typeof payload.orderId === 'number' ? String(payload.orderId) : visitor);
    }
    if (event.event_name === 'CHECKOUT_SCREEN_CONVERSION') {
      variant.conversions.add(typeof payload.orderId === 'number' ? String(payload.orderId) : visitor);
      variant.convertedVisitors.add(visitor);
    }
    if (event.event_name === 'CHECKOUT_SCREEN_FRICTION') {
      variant.friction.add(visitor);
      variant.frictionEvents++;
    }
  }

  const paidOrderTotals = new Map<string, { revenue: number; totalCollected: number; deliveryFees: number }>();
  for (const order of orders) {
    if (!['paid', 'delivered', 'completed'].includes(String(order.status || '').toLowerCase())) continue;
    const total = Number(order.total_price);
    const deliveryFee = Number(order.delivery_cost || 0);
    if (Number.isFinite(total) && total >= 0 && Number.isFinite(deliveryFee) && deliveryFee >= 0) {
      paidOrderTotals.set(String(order.id), {
        revenue: Math.max(0, total - deliveryFee),
        totalCollected: total,
        deliveryFees: deliveryFee
      });
    }
  }

  return {
    A: summarizeVariant(variants.A, paidOrderTotals),
    B: summarizeVariant(variants.B, paidOrderTotals)
  };
}

function summarizeVariant(input: {
  visitors: Set<string>;
  orders: Set<string>;
  conversions: Set<string>;
  convertedVisitors: Set<string>;
  friction: Set<string>;
  frictionEvents: number;
}, paidOrderTotals: Map<string, { revenue: number; totalCollected: number; deliveryFees: number }>) {
  const convertedOrderIds = [...input.conversions].filter(orderId => paidOrderTotals.has(orderId));
  const revenue = convertedOrderIds.reduce((sum, orderId) => sum + (paidOrderTotals.get(orderId)?.revenue || 0), 0);
  const totalCollected = convertedOrderIds.reduce((sum, orderId) => sum + (paidOrderTotals.get(orderId)?.totalCollected || 0), 0);
  const deliveryFees = convertedOrderIds.reduce((sum, orderId) => sum + (paidOrderTotals.get(orderId)?.deliveryFees || 0), 0);
  return {
    visitors: input.visitors.size,
    orders: input.orders.size,
    conversions: input.convertedVisitors.size,
    conversionRate: input.visitors.size ? input.convertedVisitors.size / input.visitors.size : 0,
    revenue,
    totalCollected,
    deliveryFees,
    averageOrderValue: convertedOrderIds.length ? revenue / convertedOrderIds.length : 0,
    revenuePerVisitor: input.visitors.size ? revenue / input.visitors.size : 0,
    frictionVisitors: input.friction.size,
    frictionRate: input.visitors.size ? input.friction.size / input.visitors.size : 0,
    frictionEvents: input.frictionEvents
  };
}
