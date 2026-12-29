const EMAIL_PATTERN = /[\w.+-]+@[\w.-]+\.[a-z]{2,}/i;
const PHONE_PATTERN = /(?:\+?254|0)(?:[\s()-]*\d){9}|(?:^|[^\d])[17]\d{8}(?:$|[^\d])/;
const KNOWN_UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_id', 'utm_content'];

export function normalizeCampaignLabel(value, maxLength = 120) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().normalize('NFKC');
  if (!trimmed || EMAIL_PATTERN.test(trimmed) || PHONE_PATTERN.test(trimmed)) return null;

  const limit = Number.isSafeInteger(maxLength) ? Math.max(1, Math.min(maxLength, 160)) : 120;
  const normalized = trimmed.toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, limit)
    .replace(/[._-]+$/g, '');
  return normalized || null;
}

function sourceFromReferrer(referrer) {
  if (typeof referrer !== 'string' || !referrer.trim()) return 'direct';
  try {
    const host = new URL(referrer).hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'instagram.com' || host.endsWith('.instagram.com')) return 'instagram';
    if (host === 'facebook.com' || host.endsWith('.facebook.com')) return 'facebook';
    if (host === 'x.com' || host.endsWith('.x.com')
      || host === 'twitter.com' || host.endsWith('.twitter.com')
      || host === 't.co' || host.endsWith('.t.co')) return 'x';
    if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) return 'tiktok';
    if (host === 'google.com' || host.endsWith('.google.com')) return 'google';
    if (host === 'youtube.com' || host.endsWith('.youtube.com')) return 'youtube';
    return 'referral';
  } catch {
    return 'referral';
  }
}

export function resolveCampaignAttribution(searchParams, saved = {}, referrer = '') {
  const savedCampaign = normalizeCampaignLabel(saved.campaign, 120);
  const savedSource = normalizeCampaignLabel(
    typeof saved.source === 'string' ? saved.source.replace(/^campaign:\s*/i, '') : '',
    80
  );
  if (savedSource && savedCampaign && !['direct', 'unattributed'].includes(savedCampaign)) {
    return {
      source: savedSource,
      medium: normalizeCampaignLabel(saved.medium, 60) || 'unknown',
      campaign: savedCampaign,
      id: normalizeCampaignLabel(saved.id, 80),
      content: normalizeCampaignLabel(saved.content, 120)
    };
  }

  const incoming = KNOWN_UTM_KEYS.some(key => searchParams?.has(key));
  if (incoming) {
    return {
      source: normalizeCampaignLabel(searchParams.get('utm_source'), 80) || sourceFromReferrer(referrer),
      medium: normalizeCampaignLabel(searchParams.get('utm_medium'), 60) || 'unknown',
      campaign: normalizeCampaignLabel(searchParams.get('utm_campaign'), 120) || 'unattributed',
      id: normalizeCampaignLabel(searchParams.get('utm_id'), 80),
      content: normalizeCampaignLabel(searchParams.get('utm_content'), 120)
    };
  }

  if (savedSource) {
    return {
      source: savedSource,
      medium: normalizeCampaignLabel(saved.medium, 60) || 'unknown',
      campaign: normalizeCampaignLabel(saved.campaign, 120) || 'unattributed',
      id: normalizeCampaignLabel(saved.id, 80),
      content: normalizeCampaignLabel(saved.content, 120)
    };
  }

  return {
    source: sourceFromReferrer(referrer),
    medium: referrer ? 'referral' : 'direct',
    campaign: 'direct',
    id: null,
    content: null
  };
}

export function resolveLastTouchAttribution(searchParams, saved = {}, firstTouch = {}, referrer = '') {
  if (KNOWN_UTM_KEYS.some(key => searchParams?.has(key))) {
    return resolveCampaignAttribution(searchParams, {}, referrer);
  }

  const savedCampaign = normalizeCampaignLabel(saved.campaign, 120);
  const savedSource = normalizeCampaignLabel(
    typeof saved.source === 'string' ? saved.source.replace(/^campaign:\s*/i, '') : '',
    80
  );
  if (savedSource && savedCampaign && !['direct', 'unattributed'].includes(savedCampaign)) {
    return {
      source: savedSource,
      medium: normalizeCampaignLabel(saved.medium, 60) || 'unknown',
      campaign: savedCampaign,
      id: normalizeCampaignLabel(saved.id, 80),
      content: normalizeCampaignLabel(saved.content, 120)
    };
  }

  return firstTouch.source ? firstTouch : resolveCampaignAttribution(searchParams, {}, referrer);
}

function parseDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const time = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(time) ? time : null;
}

function prorateSpend(entry, windowStart, windowEnd) {
  const entryStart = parseDay(String(entry.period_start || ''));
  const entryEnd = parseDay(String(entry.period_end || ''));
  const start = parseDay(windowStart);
  const end = parseDay(windowEnd);
  const amount = Number(entry.spend_ksh);
  if ([entryStart, entryEnd, start, end].some(value => value === null)
    || !Number.isFinite(amount) || amount < 0 || entryEnd < entryStart) return 0;

  const overlapStart = Math.max(entryStart, start);
  const overlapEnd = Math.min(entryEnd, end);
  if (overlapEnd < overlapStart) return 0;
  const totalDays = Math.floor((entryEnd - entryStart) / 86_400_000) + 1;
  const overlapDays = Math.floor((overlapEnd - overlapStart) / 86_400_000) + 1;
  return amount * overlapDays / totalDays;
}

export function summarizeCampaignPerformance(sessions, orders, spendEntries, windowStart, windowEnd) {
  const rows = new Map();
  const sessionKeys = new Map();
  const ensureRow = (source, medium, campaign) => {
    const key = `${source}\u0000${medium}\u0000${campaign}`;
    if (!rows.has(key)) {
      rows.set(key, {
        source,
        medium,
        campaign,
        sessions: new Set(),
        convertedSessions: new Set(),
        orders: new Set(),
        revenue: 0,
        spend: 0
      });
    }
    return { key, row: rows.get(key) };
  };

  for (const session of sessions) {
    if (session.analytics_consent !== true || typeof session.id !== 'string' || !session.id) continue;
    const rawSource = typeof session.last_touch_source === 'string'
      ? session.last_touch_source
      : typeof session.source_channel === 'string'
        ? session.source_channel.replace(/^campaign:\s*/i, '')
      : '';
    const source = normalizeCampaignLabel(rawSource, 80);
    const medium = normalizeCampaignLabel(session.last_touch_medium || session.attribution_medium, 60) || 'unknown';
    const campaign = normalizeCampaignLabel(session.last_touch_campaign || session.campaign_id, 120);
    if (!source || ['direct', 'unattributed'].includes(source)
      || !campaign || ['direct', 'unattributed'].includes(campaign)) continue;
    const { key, row } = ensureRow(source, medium, campaign);
    if (row.sessions.has(session.id)) continue;
    row.sessions.add(session.id);
    sessionKeys.set(session.id, key);
  }

  for (const entry of spendEntries) {
    const source = normalizeCampaignLabel(entry.source, 80);
    const medium = normalizeCampaignLabel(entry.medium, 60) || 'unknown';
    const campaign = normalizeCampaignLabel(entry.campaign, 120);
    if (!source || !campaign) continue;
    const { row } = ensureRow(source, medium, campaign);
    row.spend += prorateSpend(entry, windowStart, windowEnd);
  }

  const startTime = parseDay(windowStart);
  const endTime = parseDay(windowEnd);
  const seenOrders = new Set();
  for (const order of orders) {
    const status = typeof order.status === 'string' ? order.status.toLowerCase() : '';
    if (!['paid', 'delivered', 'completed'].includes(status)) continue;
    const orderTime = Date.parse(order.created_at);
    if (!Number.isFinite(orderTime) || startTime === null || endTime === null
      || orderTime < startTime || orderTime >= endTime + 86_400_000) continue;
    const orderId = String(order.id ?? '');
    if (!orderId || seenOrders.has(orderId)) continue;
    const analyticsSessionId = order.analytics_session_id || order.session_id;
    const sessionKey = sessionKeys.get(analyticsSessionId);
    if (!sessionKey) continue;
    const orderSource = normalizeCampaignLabel(order.last_touch_source, 80);
    const orderMedium = normalizeCampaignLabel(order.last_touch_medium, 60);
    const orderCampaign = normalizeCampaignLabel(order.last_touch_campaign, 120);
    const key = orderSource && orderMedium && orderCampaign
      && !['direct', 'unattributed'].includes(orderCampaign)
      ? ensureRow(orderSource, orderMedium, orderCampaign).key
      : sessionKey;
    seenOrders.add(orderId);
    const row = rows.get(key);
    row.orders.add(orderId);
    row.convertedSessions.add(analyticsSessionId);
    const revenue = Number(order.total_price);
    if (Number.isFinite(revenue) && revenue > 0) row.revenue += revenue;
  }

  const campaigns = [...rows.values()]
    .filter(row => row.sessions.size >= 5)
    .map(row => {
      const spend = Math.round(row.spend * 100) / 100;
      const revenue = Math.round(row.revenue * 100) / 100;
      return {
        source: row.source,
        medium: row.medium,
        campaign: row.campaign,
        sessions: row.sessions.size,
        convertedSessions: row.convertedSessions.size,
        orders: row.orders.size,
        revenue,
        spend,
        roas: spend > 0 ? Math.round(revenue / spend * 100) / 100 : null
      };
    })
    .sort((left, right) => right.revenue - left.revenue || right.sessions - left.sessions);

  const totals = campaigns.reduce((result, row) => ({
    sessions: result.sessions + row.sessions,
    convertedSessions: result.convertedSessions + row.convertedSessions,
    orders: result.orders + row.orders,
    revenue: result.revenue + row.revenue,
    spend: result.spend + row.spend
  }), { sessions: 0, convertedSessions: 0, orders: 0, revenue: 0, spend: 0 });
  totals.revenue = Math.round(totals.revenue * 100) / 100;
  totals.spend = Math.round(totals.spend * 100) / 100;

  return {
    campaigns,
    totals: {
      ...totals,
      roas: totals.spend > 0 ? Math.round(totals.revenue / totals.spend * 100) / 100 : null
    }
  };
}

export function buildCampaignTrackingLink({ origin, destination, source, medium, campaign, content = '', id = '' }) {
  const base = new URL(origin);
  if (typeof destination !== 'string' || !destination.startsWith('/') || destination.startsWith('//')) {
    throw new Error('Choose a same-site landing path.');
  }
  const url = new URL(destination, base);
  if (url.origin !== base.origin) throw new Error('Campaign links must stay on this site.');

  const normalizedSource = normalizeCampaignLabel(source, 80);
  const normalizedMedium = normalizeCampaignLabel(medium, 60);
  const normalizedCampaign = normalizeCampaignLabel(campaign, 120);
  const normalizedContent = normalizeCampaignLabel(content, 120);
  const normalizedId = normalizeCampaignLabel(id, 80);
  if (!normalizedSource || ['direct', 'unattributed'].includes(normalizedSource)
    || !normalizedMedium || !normalizedCampaign || ['direct', 'unattributed'].includes(normalizedCampaign)) {
    throw new Error('Enter valid, non-personal source, medium, and campaign labels.');
  }

  url.searchParams.set('utm_source', normalizedSource);
  url.searchParams.set('utm_medium', normalizedMedium);
  url.searchParams.set('utm_campaign', normalizedCampaign);
  if (id && !normalizedId) throw new Error('Enter a valid, non-personal campaign ID.');
  if (normalizedId) url.searchParams.set('utm_id', normalizedId);
  if (normalizedContent) url.searchParams.set('utm_content', normalizedContent);
  return url.toString();
}
