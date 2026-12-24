import { NextResponse } from 'next/server';
import { getAdminSession, hasAdminPermission } from '@/lib/adminAccess.server';
import { createServerSupabaseClient } from '@/lib/serverSupabase';

export const dynamic = 'force-dynamic';

type QuizAnswers = {
  drinkType?: string;
  strength?: string;
  taste?: string;
  budget?: string;
};

type RecommendedProduct = {
  product_id: number;
  price: number;
  ad_label: string;
};

type QuizEventRow = {
  id: number;
  event_name: string;
  session_id: string | null;
  payload: Record<string, unknown> | null;
  created_at: string;
};

type OrderRow = {
  id: number;
  session_id: string | null;
  total_price: number | string | null;
  user_id: string | null;
  customer_email: string | null;
  customer_phone: string | null;
  created_at: string;
};

type OrderItemRow = {
  order_id: number;
  product_id: number | null;
  quantity: number | null;
  unit_price: number | string | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readAnswers(value: unknown): QuizAnswers {
  if (!isRecord(value)) return {};
  return {
    ...(typeof value.drinkType === 'string' ? { drinkType: value.drinkType } : {}),
    ...(typeof value.strength === 'string' ? { strength: value.strength } : {}),
    ...(typeof value.taste === 'string' ? { taste: value.taste } : {}),
    ...(typeof value.budget === 'string' ? { budget: value.budget } : {})
  };
}

function readRecommendations(value: unknown): RecommendedProduct[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(item => {
    if (!isRecord(item)) return [];
    const productId = Number(item.product_id);
    const price = Number(item.price);
    if (!Number.isSafeInteger(productId) || productId < 1 || !Number.isFinite(price) || price < 0) return [];
    return [{
      product_id: productId,
      price,
      ad_label: typeof item.ad_label === 'string' && item.ad_label.trim()
        ? item.ad_label.trim().slice(0, 120)
        : 'Unlabelled placement'
    }];
  });
}

function readAttribution(value: unknown) {
  if (!isRecord(value)) return { source: 'Direct', campaign: 'Direct', content: '' };
  const rawSource = typeof value.source === 'string' ? value.source.trim() : '';
  const rawCampaign = typeof value.campaign === 'string' ? value.campaign.trim() : '';
  const rawContent = typeof value.content === 'string' ? value.content.trim() : '';
  return {
    source: rawSource.slice(0, 100) || 'Direct',
    campaign: rawCampaign.slice(0, 120) || 'Direct',
    content: rawContent.slice(0, 120)
  };
}

function addToMap<K, T>(map: Map<K, T>, key: K, create: () => T) {
  let value = map.get(key);
  if (!value) {
    value = create();
    map.set(key, value);
  }
  return value;
}

export async function GET(request: Request) {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Admin access required.' }, { status: 401 });
  if (!hasAdminPermission(session, 'can_view_revenue')) {
    return NextResponse.json({ error: 'Drink quiz performance requires revenue permission.' }, { status: 403 });
  }
  const database = createServerSupabaseClient();
  if (!database) return NextResponse.json({ error: 'Server-side analytics database access is not configured.' }, { status: 503 });

  const requestedDays = Number(new URL(request.url).searchParams.get('days') || 30);
  const days = Number.isFinite(requestedDays) ? Math.min(90, Math.max(1, Math.floor(requestedDays))) : 30;
  const sinceDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const since = sinceDate.toISOString();
  const today = new Date();
  const eventRows: QuizEventRow[] = [];

  for (let offset = 0; offset < 20_000; offset += 1000) {
    const { data, error } = await database
      .from('analytics_events')
      .select('id,event_name,session_id,payload,created_at')
      .in('event_name', ['DRINK_QUIZ_RECOMMENDATIONS_SHOWN', 'DRINK_QUIZ_ADD_TO_CART'])
      .gte('created_at', since)
      .order('created_at', { ascending: true })
      .range(offset, offset + 999);
    if (error) {
      console.error('[DrinkQuizPerformance] Could not load quiz analytics events:', error);
      return NextResponse.json({ error: 'Drink quiz event data could not be loaded.' }, { status: 503 });
    }
    eventRows.push(...(data || []) as QuizEventRow[]);
    if (!data || data.length < 1000) break;
  }

  const recommendationEvents = eventRows
    .filter(row => row.event_name === 'DRINK_QUIZ_RECOMMENDATIONS_SHOWN' && row.session_id)
    .map(row => ({
      ...row,
      payload: row.payload || {},
      recommendations: readRecommendations(row.payload?.recommendations),
      answers: readAnswers(row.payload?.answers),
      attribution: readAttribution(row.payload?.attribution),
      quizKey: `${row.session_id}:${String(row.payload?.quiz_session_id || row.id)}`
    }));
  const sessionIds = [...new Set(recommendationEvents.map(event => event.session_id).filter((value): value is string => Boolean(value)))];
  const productIds = [...new Set(recommendationEvents.flatMap(event => event.recommendations.map(product => product.product_id)))];

  const orders: OrderRow[] = [];
  for (let offset = 0; offset < sessionIds.length; offset += 100) {
    const batch = sessionIds.slice(offset, offset + 100);
    const { data, error } = await database.from('orders')
      .select('id,session_id,total_price,user_id,customer_email,customer_phone,created_at')
      .in('session_id', batch)
      .eq('status', 'Delivered')
      .gte('created_at', since)
      .order('created_at', { ascending: false });
    if (error) {
      console.error('[DrinkQuizPerformance] Could not load delivered quiz-attributed orders:', error);
      return NextResponse.json({ error: 'Delivered orders could not be matched to quiz sessions.' }, { status: 503 });
    }
    orders.push(...(data || []) as OrderRow[]);
  }

  const orderIds = orders.map(order => order.id);
  const priorCustomers = new Set<string>();
  const userIds = [...new Set(orders.map(order => order.user_id).filter((value): value is string => Boolean(value)))];
  const phones = [...new Set(orders.map(order => order.customer_phone).filter((value): value is string => Boolean(value)))];
  const emails = [...new Set(orders.map(order => order.customer_email?.trim().toLowerCase()).filter((value): value is string => Boolean(value)))];
  for (const [column, values] of [['user_id', userIds], ['customer_phone', phones], ['customer_email', emails]] as const) {
    for (let offset = 0; offset < values.length; offset += 100) {
      const { data, error } = await database.from('orders')
        .select('user_id,customer_email,customer_phone')
        .lt('created_at', since)
        .in(column, values.slice(offset, offset + 100))
        .in('status', ['Paid', 'Delivered']);
      if (error) {
        console.error('[DrinkQuizPerformance] Could not check previous customer orders:', error);
        return NextResponse.json({ error: 'New-customer CAC could not be verified against prior order history.' }, { status: 503 });
      }
      for (const priorOrder of data || []) {
        if (priorOrder.user_id) priorCustomers.add(priorOrder.user_id);
        const priorPhone = (priorOrder.customer_phone || '').replace(/\D/g, '');
        if (priorPhone) priorCustomers.add(`phone:${priorPhone}`);
        const priorEmail = priorOrder.customer_email?.trim().toLowerCase();
        if (priorEmail) priorCustomers.add(`email:${priorEmail}`);
      }
    }
  }

  const orderItems: OrderItemRow[] = [];
  for (let offset = 0; offset < orderIds.length; offset += 100) {
    const { data, error } = await database.from('order_items')
      .select('order_id,product_id,quantity,unit_price')
      .in('order_id', orderIds.slice(offset, offset + 100))
      .not('product_id', 'is', null);
    if (error) {
      console.error('[DrinkQuizPerformance] Could not load purchased quiz products:', error);
      return NextResponse.json({ error: 'Purchased products could not be matched to quiz recommendations.' }, { status: 503 });
    }
    orderItems.push(...(data || []) as OrderItemRow[]);
  }

  const productNames = new Map<number, { name: string; category: string | null }>();
  for (let offset = 0; offset < productIds.length; offset += 500) {
    const { data, error } = await database.from('products')
      .select('id,name,category')
      .in('id', productIds.slice(offset, offset + 500));
    if (error) {
      console.error('[DrinkQuizPerformance] Could not load recommended product names:', error);
      return NextResponse.json({ error: 'Recommended product details could not be loaded.' }, { status: 503 });
    }
    for (const product of data || []) {
      productNames.set(Number(product.id), { name: product.name, category: product.category });
    }
  }

  const orderItemsByOrder = new Map<number, OrderItemRow[]>();
  for (const item of orderItems) {
    const rows = orderItemsByOrder.get(item.order_id) || [];
    rows.push(item);
    orderItemsByOrder.set(item.order_id, rows);
  }

  const productMetrics = new Map<number, {
    productId: number;
    name: string;
    category: string | null;
    impressionQuizzes: Set<string>;
    cartQuizzes: Set<string>;
    orders: Set<number>;
    units: number;
    revenue: number;
    recommendationPrices: number[];
    paidPrices: number[];
  }>();
  const adMetrics = new Map<string, {
    label: string;
    productId: number;
    name: string;
    impressionQuizzes: Set<string>;
    cartQuizzes: Set<string>;
    orders: Set<number>;
    revenue: number;
  }>();
  const priceMetrics = new Map<string, {
    productId: number;
    name: string;
    price: number;
    impressions: Set<string>;
    orders: Set<number>;
    revenue: number;
    paidPrices: number[];
  }>();
  const specMetrics = new Map<string, {
    dimension: string;
    value: string;
    quizzes: Set<string>;
    orders: Set<number>;
    revenue: number;
  }>();
  const campaignMetrics = new Map<string, {
    source: string;
    campaign: string;
    contentVariants: Set<string>;
    quizzes: Set<string>;
    cartSessions: Set<string>;
    orders: Set<number>;
    customers: Set<string>;
    revenue: number;
    newCustomers: Set<string>;
  }>();
  const recommendationEventsBySession = new Map<string, typeof recommendationEvents>();
  const cartSessionsByProduct = new Map<number, Set<string>>();
  const cartSessionsByAd = new Map<string, Set<string>>();

  for (const event of recommendationEvents) {
    const sessionId = event.session_id!;
    const sessionEvents = recommendationEventsBySession.get(sessionId) || [];
    sessionEvents.push(event);
    recommendationEventsBySession.set(sessionId, sessionEvents);

    const campaignKey = `${event.attribution.source}\u0000${event.attribution.campaign}`;
    const campaign = addToMap(campaignMetrics, campaignKey, () => ({
      source: event.attribution.source,
      campaign: event.attribution.campaign,
      contentVariants: new Set<string>(),
      quizzes: new Set<string>(),
      cartSessions: new Set<string>(),
      orders: new Set<number>(),
      customers: new Set<string>(),
      revenue: 0,
      newCustomers: new Set<string>()
    }));
    campaign.quizzes.add(event.quizKey);
    if (event.attribution.content) campaign.contentVariants.add(event.attribution.content);

    for (const recommendation of event.recommendations) {
      const info = productNames.get(recommendation.product_id);
      const metric = addToMap(productMetrics, recommendation.product_id, () => ({
        productId: recommendation.product_id,
        name: info?.name || `Product ${recommendation.product_id}`,
        category: info?.category || null,
        impressionQuizzes: new Set<string>(),
        cartQuizzes: new Set<string>(),
        orders: new Set<number>(),
        units: 0,
        revenue: 0,
        recommendationPrices: [],
        paidPrices: []
      }));
      metric.impressionQuizzes.add(event.quizKey);
      metric.recommendationPrices.push(recommendation.price);

      const priceKey = `${recommendation.product_id}\u0000${recommendation.price}`;
      addToMap(priceMetrics, priceKey, () => ({
        productId: recommendation.product_id,
        name: info?.name || `Product ${recommendation.product_id}`,
        price: recommendation.price,
        impressions: new Set<string>(),
        orders: new Set<number>(),
        revenue: 0,
        paidPrices: []
      })).impressions.add(event.quizKey);

      const adKey = `${recommendation.product_id}\u0000${recommendation.ad_label}`;
      const adMetric = addToMap(adMetrics, adKey, () => ({
        label: recommendation.ad_label,
        productId: recommendation.product_id,
        name: info?.name || `Product ${recommendation.product_id}`,
        impressionQuizzes: new Set<string>(),
        cartQuizzes: new Set<string>(),
        orders: new Set<number>(),
        revenue: 0
      }));
      adMetric.impressionQuizzes.add(event.quizKey);

    }

    for (const [dimension, value] of Object.entries(event.answers)) {
      if (!['drinkType', 'strength', 'taste', 'budget'].includes(dimension) || !value) continue;
      const specKey = `${dimension}\u0000${value}`;
      addToMap(specMetrics, specKey, () => ({
        dimension,
        value,
        quizzes: new Set<string>(),
        orders: new Set<number>(),
        revenue: 0
      })).quizzes.add(event.quizKey);
    }
  }

  for (const event of eventRows.filter(row => row.event_name === 'DRINK_QUIZ_ADD_TO_CART' && row.session_id)) {
    const productId = Number(event.payload?.product_id);
    if (!Number.isSafeInteger(productId) || productId < 1) continue;
    const sessionId = event.session_id!;
    const quizKey = `${sessionId}:${String(event.payload?.quiz_session_id || event.id)}`;
    cartSessionsByProduct.set(productId, cartSessionsByProduct.get(productId) || new Set<string>());
    cartSessionsByProduct.get(productId)!.add(quizKey);
    const adLabel = typeof event.payload?.ad_label === 'string' && event.payload.ad_label.trim()
      ? event.payload.ad_label.trim()
      : 'Unlabelled placement';
    const adCartKey = `${productId}\u0000${adLabel}`;
    cartSessionsByAd.set(adCartKey, cartSessionsByAd.get(adCartKey) || new Set<string>());
    cartSessionsByAd.get(adCartKey)!.add(quizKey);
    const attribution = readAttribution(event.payload?.attribution);
    const campaign = campaignMetrics.get(`${attribution.source}\u0000${attribution.campaign}`);
    campaign?.cartSessions.add(sessionId);
  }

  for (const order of orders) {
    const sessionId = order.session_id;
    if (!sessionId) continue;
    const eligibleRecommendationEvents = (recommendationEventsBySession.get(sessionId) || [])
      .filter(event => event.created_at <= order.created_at);
    const latestRecommendation = eligibleRecommendationEvents[eligibleRecommendationEvents.length - 1];
    const attribution = latestRecommendation?.attribution || { source: 'Direct', campaign: 'Direct', content: '' };
    const campaignKey = `${attribution.source}\u0000${attribution.campaign}`;
    const campaign = addToMap(campaignMetrics, campaignKey, () => ({
      source: attribution.source,
      campaign: attribution.campaign,
      contentVariants: new Set<string>(),
      quizzes: new Set<string>(),
      cartSessions: new Set<string>(),
      orders: new Set<number>(),
      customers: new Set<string>(),
      revenue: 0,
      newCustomers: new Set<string>()
    }));
    campaign.orders.add(order.id);
    campaign.revenue += Number(order.total_price || 0);
    const phone = (order.customer_phone || '').replace(/\D/g, '');
    const email = order.customer_email?.trim().toLowerCase();
    const customerKey = order.user_id || (email ? `email:${email}` : phone ? `phone:${phone}` : `order:${order.id}`);
    campaign.customers.add(customerKey);
    if (!priorCustomers.has(customerKey)
      && (!phone || !priorCustomers.has(`phone:${phone}`))
      && (!email || !priorCustomers.has(`email:${email}`))) {
      campaign.newCustomers.add(customerKey);
    }

    const purchasedByProduct = new Map<number, { quantity: number; revenue: number; paidPrices: number[] }>();
    for (const item of orderItemsByOrder.get(order.id) || []) {
      const productId = Number(item.product_id);
      const quantity = Number(item.quantity || 0);
      const unitPrice = Number(item.unit_price);
      if (!Number.isSafeInteger(productId) || quantity <= 0 || !Number.isFinite(unitPrice) || unitPrice < 0) continue;
      const current = purchasedByProduct.get(productId) || { quantity: 0, revenue: 0, paidPrices: [] };
      current.quantity += quantity;
      current.revenue += quantity * unitPrice;
      current.paidPrices.push(unitPrice);
      purchasedByProduct.set(productId, current);
    }

    const recommended = new Set(eligibleRecommendationEvents.flatMap(event => event.recommendations.map(row => row.product_id)));
    const specificationRevenueCounted = new Set<string>();
    const priceRevenueCounted = new Set<string>();
    for (const [productId, purchase] of purchasedByProduct) {
      if (!recommended.has(productId)) continue;
      const metric = productMetrics.get(productId);
      if (metric) {
        metric.orders.add(order.id);
        metric.units += purchase.quantity;
        metric.revenue += purchase.revenue;
        metric.paidPrices.push(...purchase.paidPrices);
      }
      const labels = new Set(eligibleRecommendationEvents.flatMap(event =>
        event.recommendations
          .filter(recommendation => recommendation.product_id === productId)
          .map(recommendation => recommendation.ad_label)
      ));
      for (const label of labels) {
        const adMetric = adMetrics.get(`${productId}\u0000${label}`);
        if (adMetric) {
          adMetric.orders.add(order.id);
          adMetric.revenue += purchase.revenue;
        }
      }
      for (const event of eligibleRecommendationEvents) {
        if (!event.recommendations.some(recommendation => recommendation.product_id === productId)) continue;
        for (const recommendation of event.recommendations.filter(row => row.product_id === productId)) {
          const priceKey = `${productId}\u0000${recommendation.price}`;
          const priceMetric = priceMetrics.get(priceKey);
          if (priceMetric) {
            priceMetric.orders.add(order.id);
            priceMetric.paidPrices.push(...purchase.paidPrices);
            if (!priceRevenueCounted.has(priceKey)) {
              priceMetric.revenue += purchase.revenue;
              priceRevenueCounted.add(priceKey);
            }
          }
        }
        for (const [dimension, value] of Object.entries(event.answers)) {
          if (!['drinkType', 'strength', 'taste', 'budget'].includes(dimension) || !value) continue;
          const specKey = `${dimension}\u0000${value}`;
          const specMetric = specMetrics.get(specKey);
          if (specMetric) {
            specMetric.orders.add(order.id);
            const revenueKey = `${specKey}\u0000${productId}`;
            if (!specificationRevenueCounted.has(revenueKey)) {
              specMetric.revenue += purchase.revenue;
              specificationRevenueCounted.add(revenueKey);
            }
          }
        }
      }
    }
  }

  const spendResult = await database.from('drink_quiz_ad_spend')
    .select('source,campaign,spend_ksh,period_start,period_end')
    .lte('period_start', today.toISOString().slice(0, 10))
    .gte('period_end', sinceDate.toISOString().slice(0, 10));
  if (spendResult.error) {
    console.error('[DrinkQuizPerformance] Could not load ad spend:', spendResult.error);
    const missingMigration = spendResult.error.code === '42P01' || spendResult.error.code === 'PGRST205';
    return NextResponse.json({
      error: missingMigration
        ? 'Apply supabase/DRINK_QUIZ_MERCHANDISING_MIGRATION.sql before viewing CAC.'
        : 'Ad spend could not be loaded for CAC reporting.'
    }, { status: 503 });
  }

  const spendByCampaign = new Map<string, number>();
  const windowStart = sinceDate.toISOString().slice(0, 10);
  const windowEnd = today.toISOString().slice(0, 10);
  for (const row of spendResult.data || []) {
    const start = String(row.period_start);
    const end = String(row.period_end);
    const overlapStart = start > windowStart ? start : windowStart;
    const overlapEnd = end < windowEnd ? end : windowEnd;
    const totalDays = Math.max(1, Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1);
    const overlapDays = Math.max(0, Math.round((Date.parse(`${overlapEnd}T00:00:00Z`) - Date.parse(`${overlapStart}T00:00:00Z`)) / 86_400_000) + 1);
    if (!overlapDays) continue;
    const key = `${row.source}\u0000${row.campaign}`;
    spendByCampaign.set(key, (spendByCampaign.get(key) || 0) + Number(row.spend_ksh) * overlapDays / totalDays);
    addToMap(campaignMetrics, key, () => ({
      source: row.source,
      campaign: row.campaign,
      contentVariants: new Set<string>(),
      quizzes: new Set<string>(),
      cartSessions: new Set<string>(),
      orders: new Set<number>(),
      customers: new Set<string>(),
      revenue: 0,
      newCustomers: new Set<string>()
    }));
  }

  const campaigns = [...campaignMetrics.values()].map(row => {
    const key = `${row.source}\u0000${row.campaign}`;
    const spend = spendByCampaign.get(key) || 0;
    return {
      source: row.source,
      campaign: row.campaign,
      contentVariants: [...row.contentVariants].sort(),
      recommendationSessions: row.quizzes.size,
      addToCartSessions: row.cartSessions.size,
      deliveredOrders: row.orders.size,
      acquiredCustomers: row.customers.size,
      newCustomers: row.newCustomers.size,
      revenue: Math.round(row.revenue * 100) / 100,
      adSpendKsh: Math.round(spend * 100) / 100,
      cacKsh: row.newCustomers.size ? Math.round(spend / row.newCustomers.size * 100) / 100 : null
    };
  });

  return NextResponse.json({
    days,
    attributionNote: 'CAC uses the manually entered ad spend divided by unique customers with a delivered order in a tracked quiz session. Attribution is directional, not proof that an ad caused a sale.',
    totals: {
      recommendationSessions: new Set(recommendationEvents.map(event => event.quizKey)).size,
      deliveredOrders: orders.length,
      deliveredRevenue: Math.round(orders.reduce((sum, order) => sum + Number(order.total_price || 0), 0) * 100) / 100,
      adSpendKsh: Math.round([...spendByCampaign.values()].reduce((sum, value) => sum + value, 0) * 100) / 100
    },
    products: [...productMetrics.values()].map(row => ({
      productId: row.productId,
      name: row.name,
      category: row.category,
      impressions: row.impressionQuizzes.size,
      addToCart: row.cartQuizzes.size,
      deliveredOrders: row.orders.size,
      unitsSold: row.units,
      revenue: Math.round(row.revenue * 100) / 100,
      averageRecommendedPrice: row.recommendationPrices.length
        ? Math.round(row.recommendationPrices.reduce((sum, value) => sum + value, 0) / row.recommendationPrices.length * 100) / 100
        : null,
      averagePaidPrice: row.paidPrices.length
        ? Math.round(row.paidPrices.reduce((sum, value) => sum + value, 0) / row.paidPrices.length * 100) / 100
        : null,
      conversionRate: row.impressionQuizzes.size
        ? Math.round(row.orders.size / row.impressionQuizzes.size * 10_000) / 100
        : 0
    })).sort((a, b) => b.revenue - a.revenue || b.deliveredOrders - a.deliveredOrders),
    prices: [...priceMetrics.values()].map(row => ({
      productId: row.productId,
      productName: row.name,
      shownPrice: row.price,
      impressions: row.impressions.size,
      deliveredOrders: row.orders.size,
      conversionRate: row.impressions.size
        ? Math.round(row.orders.size / row.impressions.size * 10_000) / 100
        : 0,
      revenue: Math.round(row.revenue * 100) / 100,
      averagePaidPrice: row.paidPrices.length
        ? Math.round(row.paidPrices.reduce((sum, value) => sum + value, 0) / row.paidPrices.length * 100) / 100
        : null
    })).sort((a, b) => b.conversionRate - a.conversionRate || b.revenue - a.revenue),
    ads: [...adMetrics.values()].map(row => ({
      label: row.label,
      productId: row.productId,
      productName: row.name,
      impressions: row.impressionQuizzes.size,
      addToCart: cartSessionsByAd.get(`${row.productId}\u0000${row.label}`)?.size || 0,
      deliveredOrders: row.orders.size,
      revenue: Math.round(row.revenue * 100) / 100
    })).sort((a, b) => b.revenue - a.revenue || b.impressions - a.impressions),
    specifications: [...specMetrics.values()].map(row => ({
      dimension: row.dimension,
      value: row.value,
      recommendationSessions: row.quizzes.size,
      deliveredOrders: row.orders.size,
      productRevenue: Math.round(row.revenue * 100) / 100,
      conversionRate: row.quizzes.size
        ? Math.round(row.orders.size / row.quizzes.size * 10_000) / 100
        : 0
    })).sort((a, b) => b.productRevenue - a.productRevenue || b.recommendationSessions - a.recommendationSessions),
    campaigns: campaigns.sort((a, b) => b.revenue - a.revenue || b.recommendationSessions - a.recommendationSessions)
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}
