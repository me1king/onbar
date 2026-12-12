const COMPLETED_STATUSES = new Set(['paid', 'delivered', 'completed']);
const SEGMENTS = [
  { key: 'champions', label: 'Champions' },
  { key: 'loyal', label: 'Loyal' },
  { key: 'potential', label: 'New / potential' },
  { key: 'atRisk', label: 'At risk' },
  { key: 'lapsed', label: 'Lapsed' }
];

function customerKey(order) {
  if (order.user_id) return `user:${order.user_id}`;
  const phone = order.customer_phone?.replace(/\D/g, '');
  return phone ? `phone:${phone}` : null;
}

function monthKey(date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function percent(numerator, denominator) {
  return denominator ? Math.round(numerator / denominator * 1000) / 10 : null;
}

function scoreQuartiles(records, getValue, highIsGood) {
  const sorted = [...records].sort((left, right) => getValue(left) - getValue(right));
  const scores = new Map();
  sorted.forEach((record, index) => {
    const quartile = Math.min(3, Math.floor(index / sorted.length * 4));
    scores.set(record, highIsGood ? quartile + 1 : 4 - quartile);
  });
  return scores;
}

export function summarizeCustomerBehavior(orders, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();
  const consentedMarketingUserIds = options.consentedMarketingUserIds || new Set();
  const consentedPersonalizationUserIds = options.consentedPersonalizationUserIds || new Set();
  const customers = new Map();
  const products = new Map();
  const categories = new Map();
  const validOrders = orders.filter(order =>
    COMPLETED_STATUSES.has(String(order.status || '').toLowerCase())
      && customerKey(order)
      && Number.isFinite(new Date(order.created_at).getTime())
  );

  for (const order of validOrders) {
    const key = customerKey(order);
    const customer = customers.get(key) || {
      userId: order.user_id || null,
      purchases: [],
      totalSpend: 0
    };
    customer.userId ||= order.user_id || null;
    customer.totalSpend += Math.max(0, Number(order.total_price) || 0);
    customer.purchases.push({
      at: new Date(order.created_at),
      orderId: order.id
    });
    customers.set(key, customer);

    for (const item of order.order_items || []) {
      const product = Array.isArray(item.products) ? item.products[0] : item.products;
      const name = typeof product?.name === 'string' ? product.name.trim() : '';
      const category = typeof product?.category === 'string' ? product.category.trim() : '';
      const quantity = Math.max(0, Number(item.quantity) || 0);
      if (name && quantity > 0) {
        const stats = products.get(name) || { name, units: 0, buyers: new Set() };
        stats.units += quantity;
        stats.buyers.add(key);
        products.set(name, stats);
      }
      if (category && quantity > 0) {
        const stats = categories.get(category) || { name: category, units: 0, buyers: new Set() };
        stats.units += quantity;
        stats.buyers.add(key);
        categories.set(category, stats);
      }
    }
  }

  const segments = new Map(SEGMENTS.map(segment => [
    segment.key,
    { ...segment, customers: 0, optedInInAppMarketing: 0, optedInPersonalizedMarketing: 0 }
  ]));
  const cohortMap = new Map();
  const repeatGaps = [];

  const customerRows = [...customers.values()].map(customer => {
    customer.purchases.sort((left, right) => left.at - right.at);
    const lastPurchase = customer.purchases[customer.purchases.length - 1].at;
    return {
      customer,
      daysSinceLastPurchase: Math.max(0, (now.getTime() - lastPurchase.getTime()) / 86_400_000),
      frequency: customer.purchases.length,
      totalSpend: customer.totalSpend
    };
  });
  const recencyScores = scoreQuartiles(customerRows, row => row.daysSinceLastPurchase, false);
  const frequencyScores = scoreQuartiles(customerRows, row => row.frequency, true);
  const monetaryScores = scoreQuartiles(customerRows, row => row.totalSpend, true);

  for (const row of customerRows) {
    const { customer } = row;
    const firstPurchase = customer.purchases[0].at;
    const recency = recencyScores.get(row) || 1;
    const frequencyScore = frequencyScores.get(row) || 1;
    const monetary = monetaryScores.get(row) || 1;
    const segmentKey = recency >= 3 && frequencyScore >= 3 && monetary >= 3 ? 'champions'
      : recency >= 3 && frequencyScore >= 3 ? 'loyal'
        : recency >= 3 ? 'potential'
          : frequencyScore >= 3 ? 'atRisk' : 'lapsed';
    const segment = segments.get(segmentKey);
    segment.customers += 1;
    if (customer.userId && consentedMarketingUserIds.has(customer.userId)) {
      segment.optedInInAppMarketing += 1;
    }
    if (customer.userId && consentedPersonalizationUserIds.has(customer.userId)) {
      segment.optedInPersonalizedMarketing += 1;
    }

    const cohort = monthKey(firstPurchase);
    const cohortStats = cohortMap.get(cohort) || {
      month: cohort,
      customers: 0,
      repeatWithin30Days: 0
    };
    cohortStats.customers += 1;
    if (customer.purchases.slice(1).some(purchase =>
      (purchase.at.getTime() - firstPurchase.getTime()) <= 30 * 86_400_000
    )) {
      cohortStats.repeatWithin30Days += 1;
    }
    cohortMap.set(cohort, cohortStats);

    for (let index = 1; index < customer.purchases.length; index += 1) {
      repeatGaps.push((customer.purchases[index].at - customer.purchases[index - 1].at) / 86_400_000);
    }
  }

  const cutoff = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1));
  const cohorts = [...cohortMap.values()]
    .filter(cohort => {
      const [year, month] = cohort.month.split('-').map(Number);
      const date = new Date(Date.UTC(year, month - 1, 1));
      const matureAt = new Date(Date.UTC(year, month, 1) + 30 * 86_400_000);
      return date >= cutoff && matureAt <= now && cohort.customers >= 3;
    })
    .sort((left, right) => left.month.localeCompare(right.month))
    .map(cohort => ({
      ...cohort,
      repeatRateWithin30Days: percent(cohort.repeatWithin30Days, cohort.customers)
    }));

  const topItems = (items) => [...items.values()]
    .filter(item => item.buyers.size >= 3)
    .sort((left, right) => right.units - left.units || left.name.localeCompare(right.name))
    .slice(0, 8)
    .map(item => ({ name: item.name, units: item.units, customers: item.buyers.size }));

  return {
    windowDays: 365,
    customerCount: customers.size,
    segments: [...segments.values()],
    cohorts,
    averageDaysBetweenOrders: repeatGaps.length
      ? Math.round(repeatGaps.reduce((sum, gap) => sum + gap, 0) / repeatGaps.length)
      : null,
    topProducts: topItems(products),
    topCategories: topItems(categories),
    privacyNote: 'RFM groups use relative recency, order frequency, and recorded spend over this 12-month observation window. Product, category, and cohort counts are hidden unless at least 3 distinct customers are represented.'
  };
}

export function summarizeConsentedFunnel(sessionIds, events, orders) {
  const consentedSessions = new Set(sessionIds);
  const steps = new Map([
    ['visitors', new Set()],
    ['productViews', new Set()],
    ['cartAdds', new Set()],
    ['checkouts', new Set()],
    ['purchases', new Set()]
  ]);
  const eventToStep = new Map([
    ['PAGE_VIEW', 'visitors'],
    ['PRODUCT_VIEW', 'productViews'],
    ['ADD_TO_CART', 'cartAdds'],
    ['CHECKOUT_START', 'checkouts']
  ]);

  for (const event of events) {
    if (!event.session_id || !consentedSessions.has(event.session_id)) continue;
    const step = eventToStep.get(String(event.event_name || '').toUpperCase());
    if (step) steps.get(step).add(event.session_id);
  }

  const visitorIds = steps.get('visitors');
  for (const step of ['productViews', 'cartAdds', 'checkouts']) {
    steps.set(step, new Set([...steps.get(step)].filter(sessionId => visitorIds.has(sessionId))));
  }

  for (const order of orders) {
    if (
      COMPLETED_STATUSES.has(String(order.status || '').toLowerCase())
      && order.session_id
      && consentedSessions.has(order.session_id)
      && visitorIds.has(order.session_id)
    ) {
      steps.get('purchases').add(order.session_id);
    }
  }

  const visitors = steps.get('visitors').size;
  return {
    visitorSessions: visitors,
    productViewSessions: steps.get('productViews').size,
    cartSessions: steps.get('cartAdds').size,
    checkoutSessions: steps.get('checkouts').size,
    purchaseSessions: steps.get('purchases').size,
    productViewRate: percent(steps.get('productViews').size, visitors),
    cartRate: percent(steps.get('cartAdds').size, visitors),
    checkoutRate: percent(steps.get('checkouts').size, visitors),
    purchaseRate: percent(steps.get('purchases').size, visitors)
  };
}
