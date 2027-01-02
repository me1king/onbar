import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getAdminSession, hasAdminPermission, isSameOriginRequest } from '@/lib/adminAccess.server';
import { createServerSupabaseClient } from '@/lib/serverSupabase';
import {
  CHECKOUT_SCREEN_EXPERIMENT_EVENTS,
  CHECKOUT_SCREEN_EXPERIMENT_KEY,
  CHECKOUT_SCREEN_ROLLOUT_OPTIONS,
  DEFAULT_CHECKOUT_SCREEN_EXPERIMENT,
  parseCheckoutScreenExperimentConfig,
  summarizeCheckoutScreenEvents,
  type CheckoutScreenExperimentConfig,
  type CheckoutScreenMetricEvent,
  type CheckoutScreenOrderMetric
} from '@/lib/checkoutScreenExperiment';

export const dynamic = 'force-dynamic';

async function authorize(requireRevenue = false) {
  const session = await getAdminSession();
  if (!session) return { response: NextResponse.json({ error: 'Admin access is required.' }, { status: 401 }) };
  if (!hasAdminPermission(session, 'can_manage_marketing')
    && !hasAdminPermission(session, 'can_manage_communications')) {
    return { response: NextResponse.json({ error: 'Marketing or communications permission is required.' }, { status: 403 }) };
  }
  if (requireRevenue && !hasAdminPermission(session, 'can_view_revenue')) {
    return { response: NextResponse.json({ error: 'Revenue permission is required to view checkout experiment results.' }, { status: 403 }) };
  }
  const database = createServerSupabaseClient();
  if (!database) return { response: NextResponse.json({ error: 'Experiment database access is not configured.' }, { status: 503 }) };
  return { database };
}

async function loadExperiment(database: NonNullable<ReturnType<typeof createServerSupabaseClient>>) {
  const { data, error } = await database.from('settings')
    .select('value')
    .eq('key', CHECKOUT_SCREEN_EXPERIMENT_KEY)
    .maybeSingle();
  if (error) return { experiment: null, error };
  if (!data) return { experiment: DEFAULT_CHECKOUT_SCREEN_EXPERIMENT, error: null };
  const experiment = parseCheckoutScreenExperimentConfig(data.value);
  if (!experiment) return { experiment: null, error: new Error('Saved checkout experiment configuration is invalid.') };
  return { experiment, error: null };
}

export async function GET() {
  const access = await authorize(true);
  if ('response' in access) return access.response;

  const loaded = await loadExperiment(access.database);
  if (loaded.error || !loaded.experiment) {
    console.error('[CheckoutExperiment] Could not load configuration:', loaded.error);
    return NextResponse.json({ error: 'Checkout experiment configuration could not be loaded.' }, { status: 503 });
  }

  let metrics = { A: emptyMetrics(), B: emptyMetrics() };
  if (loaded.experiment.experimentId && loaded.experiment.startedAt) {
    const experimentId = loaded.experiment.experimentId;
    const events: CheckoutScreenMetricEvent[] = [];
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await access.database.from('analytics_events')
        .select('event_name,anonymous_id,session_id,payload')
        .in('event_name', [...CHECKOUT_SCREEN_EXPERIMENT_EVENTS])
        .eq('payload->>experimentId', experimentId)
        .gte('created_at', loaded.experiment.startedAt)
        .order('created_at', { ascending: true })
        .range(offset, offset + 999);
      if (error) {
        console.error('[CheckoutExperiment] Could not load experiment metrics:', error);
        return NextResponse.json({ error: 'Checkout experiment metrics could not be loaded.' }, { status: 503 });
      }
      events.push(...(data || []) as CheckoutScreenMetricEvent[]);
      if (!data || data.length < 1000) break;
    }
    const orderIds = [...new Set(events
      .filter(event => event.event_name === 'CHECKOUT_SCREEN_CONVERSION')
      .map(event => event.payload?.orderId)
      .filter((id): id is number => typeof id === 'number' && Number.isSafeInteger(id) && id > 0))];
    const orders: CheckoutScreenOrderMetric[] = [];
    for (let offset = 0; offset < orderIds.length; offset += 200) {
      const { data, error } = await access.database.from('orders')
        .select('id,total_price,delivery_cost,status')
        .in('id', orderIds.slice(offset, offset + 200))
        .in('status', ['paid', 'delivered', 'completed', 'Paid', 'Delivered', 'Completed']);
      if (error) {
        console.error('[CheckoutExperiment] Could not load confirmed order values:', error);
        return NextResponse.json({ error: 'Checkout experiment revenue could not be loaded.' }, { status: 503 });
      }
      orders.push(...(data || []) as CheckoutScreenOrderMetric[]);
    }
    metrics = summarizeCheckoutScreenEvents(events, experimentId, orders);
  }

  return NextResponse.json({
    experiment: loaded.experiment,
    metrics
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}

export async function PUT(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  }
  const access = await authorize();
  if ('response' in access) return access.response;

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json({ error: 'A valid checkout experiment setting is required.' }, { status: 400 });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'A valid checkout experiment setting is required.' }, { status: 400 });
  }

  if (body.mode !== 'current' && body.mode !== 'test' && body.mode !== 'new') {
    return NextResponse.json({ error: 'Choose the current checkout, a small A/B test, or the new checkout.' }, { status: 400 });
  }
  if (!CHECKOUT_SCREEN_ROLLOUT_OPTIONS.includes(body.rolloutPercent as CheckoutScreenExperimentConfig['rolloutPercent'])) {
    return NextResponse.json({ error: 'Choose a rollout of 1%, 5%, 10%, 25%, or 50%.' }, { status: 400 });
  }
  if (body.buyTwoGetOneEnabled !== undefined && typeof body.buyTwoGetOneEnabled !== 'boolean') {
    return NextResponse.json({ error: 'Choose whether the Buy 2, Get 1 offer is enabled.' }, { status: 400 });
  }

  const loaded = await loadExperiment(access.database);
  if (loaded.error || !loaded.experiment) {
    console.error('[CheckoutExperiment] Could not read existing configuration before save:', loaded.error);
    return NextResponse.json({ error: 'Current checkout experiment settings could not be verified.' }, { status: 503 });
  }

  const now = new Date().toISOString();
  const continuingTest = loaded.experiment.mode === 'test'
    && loaded.experiment.rolloutPercent === body.rolloutPercent;
  const experiment: CheckoutScreenExperimentConfig = {
    mode: body.mode,
    rolloutPercent: body.rolloutPercent as CheckoutScreenExperimentConfig['rolloutPercent'],
    buyTwoGetOneEnabled: body.buyTwoGetOneEnabled === undefined
      ? loaded.experiment.buyTwoGetOneEnabled
      : body.buyTwoGetOneEnabled,
    experimentId: body.mode === 'test'
      ? continuingTest && loaded.experiment.experimentId
        ? loaded.experiment.experimentId
        : randomUUID()
      : loaded.experiment.experimentId,
    startedAt: body.mode === 'test'
      ? continuingTest && loaded.experiment.startedAt
        ? loaded.experiment.startedAt
        : now
      : loaded.experiment.startedAt
  };
  const { error } = await access.database.from('settings').upsert({
    key: CHECKOUT_SCREEN_EXPERIMENT_KEY,
    value: experiment,
    is_published: true,
    updated_at: now
  }, { onConflict: 'key' });
  if (error) {
    console.error('[CheckoutExperiment] Could not save settings:', error);
    return NextResponse.json({ error: 'Checkout experiment settings could not be saved.' }, { status: 503 });
  }
  return NextResponse.json({ experiment }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}

function emptyMetrics() {
  return {
    visitors: 0,
    orders: 0,
    conversions: 0,
    conversionRate: 0,
    revenue: 0,
    totalCollected: 0,
    deliveryFees: 0,
    averageOrderValue: 0,
    revenuePerVisitor: 0,
    frictionVisitors: 0,
    frictionRate: 0,
    frictionEvents: 0
  };
}
