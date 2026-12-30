const journeyEventNames = new Set([
  'SPLIT_PAYMENT_LINK_OPENED',
  'SPLIT_PAYMENT_LINK_SHARED',
  'SPLIT_PAYMENT_INVITE_CREATED',
  'SPLIT_PAYMENT_ATTEMPTED',
  'SPLIT_PAYMENT_ATTEMPT_FAILED',
  'SPLIT_PAYMENT_PAGE_VIEWED',
  'SPLIT_PAYMENT_PRODUCT_BROWSED',
  'SPLIT_PAYMENT_CATEGORY_BROWSED'
]);
const inviteIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function summarizeSplitPaymentJourney(events) {
  const sessions = new Map();
  const invitesBySession = new Map();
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

    const inviteId = typeof event.payload?.split_payment_invite_id === 'string'
      ? event.payload.split_payment_invite_id
      : '';
    const journey = sessions.get(sessionId) || {
      openers: new Set(),
      shareActions: 0,
      attemptedVisitors: new Set(),
      failedStarts: 0,
      productBrowsers: new Set()
    };
    const sessionInvites = invitesBySession.get(sessionId) || new Map();
    const invite = inviteIdPattern.test(inviteId)
      ? sessionInvites.get(inviteId) || {
        recipientLabel: '',
        openers: new Set(),
        shareActions: 0,
        attemptedVisitors: new Set(),
        failedStarts: 0,
        productBrowsers: new Set(),
        pagesViewed: new Set()
      }
      : null;

    if (invite && event.event_name === 'SPLIT_PAYMENT_INVITE_CREATED') {
      const label = event.payload?.recipient_label;
      if (
        typeof label === 'string'
        && label.trim().length <= 40
        && !/[^\s@]+@[^\s@]+\.[^\s@]{2,}/i.test(label)
        && !/(?:\+?254|0)(?:[\s()-]*\d){9}/.test(label)
      ) {
        invite.recipientLabel = label.trim();
      }
    }
    if (event.event_name === 'SPLIT_PAYMENT_LINK_OPENED' && visitorId) {
      journey.openers.add(visitorId);
      allOpeners.add(`${sessionId}:${visitorId}`);
      if (invite) invite.openers.add(visitorId);
    } else if (event.event_name === 'SPLIT_PAYMENT_LINK_SHARED') {
      linkShares += 1;
      journey.shareActions += 1;
      if (invite) invite.shareActions += 1;
    } else if (event.event_name === 'SPLIT_PAYMENT_ATTEMPTED') {
      paymentAttemptEvents += 1;
      if (visitorId) {
        journey.attemptedVisitors.add(visitorId);
        allAttemptedVisitors.add(`${sessionId}:${visitorId}`);
        if (invite) invite.attemptedVisitors.add(visitorId);
      }
    } else if (event.event_name === 'SPLIT_PAYMENT_ATTEMPT_FAILED') {
      failedStartEvents += 1;
      journey.failedStarts += 1;
      if (invite) invite.failedStarts += 1;
    } else if (event.event_name === 'SPLIT_PAYMENT_PAGE_VIEWED' && invite) {
      const pagePath = event.payload?.page_path;
      if (typeof pagePath === 'string' && pagePath.startsWith('/') && pagePath.length <= 200) {
        invite.pagesViewed.add(pagePath);
      }
    } else if (
      (event.event_name === 'SPLIT_PAYMENT_PRODUCT_BROWSED'
        || event.event_name === 'SPLIT_PAYMENT_CATEGORY_BROWSED')
      && visitorId
    ) {
      journey.productBrowsers.add(visitorId);
      allProductBrowsers.add(`${sessionId}:${visitorId}`);
      if (invite) invite.productBrowsers.add(visitorId);
    }
    sessions.set(sessionId, journey);
    if (invite && inviteIdPattern.test(inviteId)) sessionInvites.set(inviteId, invite);
    invitesBySession.set(sessionId, sessionInvites);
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
      failedStarts: journey.failedStarts,
      invites: [...(invitesBySession.get(sessionId) || [])].map(([inviteId, invite]) => ({
        inviteId,
        recipientLabel: invite.recipientLabel,
        linkOpens: invite.openers.size,
        shareActions: invite.shareActions,
        attemptedVisitors: invite.attemptedVisitors.size,
        productBrowsers: invite.productBrowsers.size,
        failedStarts: invite.failedStarts,
        pagesViewed: [...invite.pagesViewed]
      }))
    }]))
  };
}
