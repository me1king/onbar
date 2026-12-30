import { getLocalConsent } from '@/lib/consentService';
import { isBuiltInAnalyticsEnabled } from '@/lib/analyticsProvider';

const journeyStorageKey = 'ob_split_payment_journey';
const anonymousIdStorageKey = 'ob_anonymous_id';
const journeyLifetimeMs = 24 * 60 * 60 * 1000;

type SplitPaymentJourneyEvent =
  | 'SPLIT_PAYMENT_LINK_OPENED'
  | 'SPLIT_PAYMENT_LINK_SHARED'
  | 'SPLIT_PAYMENT_INVITE_CREATED'
  | 'SPLIT_PAYMENT_ATTEMPTED'
  | 'SPLIT_PAYMENT_ATTEMPT_FAILED'
  | 'SPLIT_PAYMENT_PAGE_VIEWED'
  | 'SPLIT_PAYMENT_PRODUCT_BROWSED'
  | 'SPLIT_PAYMENT_CATEGORY_BROWSED';

type JourneyContext = {
  sessionId: string;
  inviteId?: string;
  expiresAt: number;
};

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function analyticsEnabled() {
  return getLocalConsent().analytics && isBuiltInAnalyticsEnabled();
}

function getAnonymousId() {
  const existing = localStorage.getItem(anonymousIdStorageKey);
  if (existing) return existing;
  const generated = `anon-${crypto.randomUUID()}`;
  localStorage.setItem(anonymousIdStorageKey, generated);
  return generated;
}

function readJourney(): JourneyContext | null {
  try {
    const saved = sessionStorage.getItem(journeyStorageKey);
    if (!saved) return null;
    const parsed: unknown = JSON.parse(saved);
    if (!parsed || typeof parsed !== 'object') return null;
    const context = parsed as Partial<JourneyContext>;
    if (
      typeof context.sessionId !== 'string'
      || !uuidPattern.test(context.sessionId)
      || (context.inviteId !== undefined && (typeof context.inviteId !== 'string' || !uuidPattern.test(context.inviteId)))
      || typeof context.expiresAt !== 'number'
      || context.expiresAt <= Date.now()
    ) {
      sessionStorage.removeItem(journeyStorageKey);
      return null;
    }
    return {
      sessionId: context.sessionId,
      ...(context.inviteId ? { inviteId: context.inviteId } : {}),
      expiresAt: context.expiresAt
    };
  } catch (error) {
    console.warn('[SplitPaymentAnalytics] Could not read the split journey context:', error);
    return null;
  }
}

async function sendEvent(
  eventName: SplitPaymentJourneyEvent,
  context: JourneyContext,
  properties: Record<string, string | number> = {}
) {
  if (!analyticsEnabled()) return false;
  try {
    const pageUrl = window.location.pathname.startsWith('/split-pay/')
      ? '/split-pay/[shared-link]'
      : window.location.pathname;
    const response = await fetch('/api/analytics/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        eventName,
        anonymousId: getAnonymousId(),
        pageUrl,
        properties: {
          ...properties,
          split_payment_session_id: context.sessionId,
          ...(properties.split_payment_invite_id || !context.inviteId
            ? {}
            : { split_payment_invite_id: context.inviteId })
        }
      })
    });
    if (!response.ok) {
      console.warn(`[SplitPaymentAnalytics] Could not record ${eventName}: HTTP ${response.status}`);
      return false;
    }
    return true;
  } catch (error) {
    console.warn(`[SplitPaymentAnalytics] Could not record ${eventName}:`, error);
    return false;
  }
}

export function clearSplitPaymentJourney() {
  try {
    sessionStorage.removeItem(journeyStorageKey);
  } catch (error) {
    console.warn('[SplitPaymentAnalytics] Could not clear the split journey context:', error);
  }
}

export async function beginSplitPaymentJourney(sessionId: string, inviteId?: string | null) {
  if (
    !uuidPattern.test(sessionId)
    || (inviteId && !uuidPattern.test(inviteId))
    || !analyticsEnabled()
  ) {
    return false;
  }
  const context = {
    sessionId,
    ...(inviteId ? { inviteId } : {}),
    expiresAt: Date.now() + journeyLifetimeMs
  };
  try {
    sessionStorage.setItem(journeyStorageKey, JSON.stringify(context));
  } catch (error) {
    console.warn('[SplitPaymentAnalytics] Could not save the split journey context:', error);
  }
  return sendEvent('SPLIT_PAYMENT_LINK_OPENED', context, inviteId
    ? { split_payment_invite_id: inviteId }
    : {});
}

export async function trackSplitPaymentJourneyEvent(
  eventName: SplitPaymentJourneyEvent,
  properties: Record<string, string | number> = {}
) {
  if (!analyticsEnabled()) return false;
  const context = readJourney();
  if (!context) return false;
  return sendEvent(eventName, context, properties);
}
