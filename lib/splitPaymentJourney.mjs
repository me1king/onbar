const journeyEventNames = new Set([
  'SPLIT_PAYMENT_LINK_OPENED',
  'SPLIT_PAYMENT_LINK_SHARED',
  'SPLIT_PAYMENT_ATTEMPTED',
  'SPLIT_PAYMENT_ATTEMPT_FAILED',
  'SPLIT_PAYMENT_PRODUCT_BROWSED',
  'SPLIT_PAYMENT_CATEGORY_BROWSED'
]);

export function summarizeSplitPaymentJourney(events) {
  const sessions = new Map();
  const allOpeners = new Set();
  const allAttemptedVisitors = new Set();
  const allProductBrowsers = new Set();
  let linkShares = 0;
  let paymentAttemptEvents = 0;
  let failedStartEvents = 0;

  for (const event of events) {
    if (!journeyEventNames.has(event.event_name)) continue;
    const sessionId = typeof event.payload?.split_payment_session_id === 'string'
      ? event.payload.split_payment_session_id
      : '';
    const visitorId = event.anonymous_id || '';
    if (!sessionId) continue;

    const journey = sessions.get(sessionId) || {
      openers: new Set(),
      shareActions: 0,
      attemptedVisitors: new Set(),
      failedStarts: 0,
      productBrowsers: new Set()
    };
    if (event.event_name === 'SPLIT_PAYMENT_LINK_OPENED' && visitorId) {
      journey.openers.add(visitorId);
      allOpeners.add(`${sessionId}:${visitorId}`);
    } else if (event.event_name === 'SPLIT_PAYMENT_LINK_SHARED') {
      linkShares += 1;
      journey.shareActions += 1;
    } else if (event.event_name === 'SPLIT_PAYMENT_ATTEMPTED') {
      paymentAttemptEvents += 1;
      if (visitorId) {
        journey.attemptedVisitors.add(visitorId);
        allAttemptedVisitors.add(`${sessionId}:${visitorId}`);
      }
    } else if (event.event_name === 'SPLIT_PAYMENT_ATTEMPT_FAILED') {
      failedStartEvents += 1;
      journey.failedStarts += 1;
    } else if (
      (event.event_name === 'SPLIT_PAYMENT_PRODUCT_BROWSED'
        || event.event_name === 'SPLIT_PAYMENT_CATEGORY_BROWSED')
      && visitorId
    ) {
      journey.productBrowsers.add(visitorId);
      allProductBrowsers.add(`${sessionId}:${visitorId}`);
    }
    sessions.set(sessionId, journey);
  }

  const linkOpens = allOpeners.size;
  const paymentAttemptVisitors = allAttemptedVisitors.size;
  const productBrowsingVisitors = allProductBrowsers.size;
  return {
    metrics: {
      linkOpens,
      linkShares,
      paymentAttemptVisitors,
      paymentAttemptEvents,
      openersWithoutAttempt: Math.max(0, linkOpens - paymentAttemptVisitors),
      openToAttemptRate: linkOpens
        ? Math.min(100, Math.round(paymentAttemptVisitors / linkOpens * 100))
        : null,
      productBrowsingVisitors,
      productBrowseRate: linkOpens
        ? Math.min(100, Math.round(productBrowsingVisitors / linkOpens * 100))
        : null,
      failedStartEvents
    },
    bySession: Object.fromEntries([...sessions].map(([sessionId, journey]) => [sessionId, {
      linkOpens: journey.openers.size,
      shareActions: journey.shareActions,
      attemptedVisitors: journey.attemptedVisitors.size,
      productBrowsers: journey.productBrowsers.size,
      failedStarts: journey.failedStarts
    }]))
  };
}
