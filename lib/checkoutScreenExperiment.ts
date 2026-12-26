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

export const DEFAULT_CHECKOUT_SCREEN_EXPERIMENT: CheckoutScreenExperimentConfig = {
  experimentId: null,
  mode: 'current',
  rolloutPercent: 5,
  startedAt: null
};

export function parseCheckoutScreenExperimentConfig(value: unknown): CheckoutScreenExperimentConfig | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (raw.mode !== 'current' && raw.mode !== 'test' && raw.mode !== 'new') return null;
  if (!CHECKOUT_SCREEN_ROLLOUT_OPTIONS.includes(raw.rolloutPercent as CheckoutScreenExperimentConfig['rolloutPercent'])) return null;
  if (raw.experimentId !== null && (typeof raw.experimentId !== 'string'
    || !/^[0-9a-f-]{36}$/i.test(raw.experimentId))) return null;
  if (raw.startedAt !== null && (typeof raw.startedAt !== 'string' || !Number.isFinite(Date.parse(raw.startedAt)))) return null;
  if (raw.mode === 'test' && (!raw.experimentId || !raw.startedAt)) return null;
  return {
    experimentId: raw.experimentId as string | null,
    mode: raw.mode,
    rolloutPercent: raw.rolloutPercent as CheckoutScreenExperimentConfig['rolloutPercent'],
    startedAt: raw.startedAt as string | null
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

export function summarizeCheckoutScreenEvents(events: CheckoutScreenMetricEvent[], experimentId: string) {
  const variants: Record<CheckoutScreenVariant, {
    visitors: Set<string>;
    orders: Set<string>;
    conversions: Set<string>;
    friction: Set<string>;
    frictionEvents: number;
  }> = {
    A: { visitors: new Set(), orders: new Set(), conversions: new Set(), friction: new Set(), frictionEvents: 0 },
    B: { visitors: new Set(), orders: new Set(), conversions: new Set(), friction: new Set(), frictionEvents: 0 }
  };

  for (const event of events) {
    const payload = event.payload || {};
    if (payload.experimentId !== experimentId || (payload.variant !== 'A' && payload.variant !== 'B')) continue;
    const variant = variants[payload.variant];
    const visitor = event.anonymous_id || event.session_id;
    if (!visitor) continue;
    if (event.event_name === 'CHECKOUT_SCREEN_EXPOSURE') variant.visitors.add(visitor);
    if (event.event_name === 'CHECKOUT_SCREEN_ORDER_CREATED') {
      variant.orders.add(typeof payload.orderId === 'number' ? String(payload.orderId) : visitor);
    }
    if (event.event_name === 'CHECKOUT_SCREEN_CONVERSION') {
      variant.conversions.add(typeof payload.orderId === 'number' ? String(payload.orderId) : visitor);
    }
    if (event.event_name === 'CHECKOUT_SCREEN_FRICTION') {
      variant.friction.add(visitor);
      variant.frictionEvents++;
    }
  }

  return {
    A: summarizeVariant(variants.A),
    B: summarizeVariant(variants.B)
  };
}

function summarizeVariant(input: {
  visitors: Set<string>;
  orders: Set<string>;
  conversions: Set<string>;
  friction: Set<string>;
  frictionEvents: number;
}) {
  return {
    visitors: input.visitors.size,
    orders: input.orders.size,
    conversions: input.conversions.size,
    conversionRate: input.visitors.size ? input.conversions.size / input.visitors.size : 0,
    frictionVisitors: input.friction.size,
    frictionRate: input.visitors.size ? input.friction.size / input.visitors.size : 0,
    frictionEvents: input.frictionEvents
  };
}
