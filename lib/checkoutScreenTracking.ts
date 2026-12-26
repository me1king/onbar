import { getLocalConsent } from '@/lib/consentService';
import type { CheckoutScreenAssignment } from '@/lib/checkoutScreenExperiment';

type CheckoutScreenEventName =
  | 'CHECKOUT_SCREEN_EXPOSURE'
  | 'CHECKOUT_SCREEN_FRICTION'
  | 'CHECKOUT_SCREEN_ORDER_CREATED'
  | 'CHECKOUT_SCREEN_CONVERSION';

export function trackCheckoutScreenEvent(
  eventName: CheckoutScreenEventName,
  assignment: CheckoutScreenAssignment,
  details: Record<string, string | number | boolean> = {}
): Promise<boolean> {
  if (typeof window === 'undefined' || !assignment.inExperiment
    || !assignment.experimentId || !getLocalConsent().analytics) return Promise.resolve(false);

  let anonymousId: string | null = null;
  let sessionId: string | null = null;
  try {
    anonymousId = localStorage.getItem('ob_checkout_experiment_visitor_id')
      || localStorage.getItem('ob_anonymous_id');
    sessionId = localStorage.getItem('ob_session_active_id')
      || localStorage.getItem('ob_session_id');
  } catch (error) {
    console.warn(`[CheckoutExperiment] ${eventName} identity could not be read:`, error);
  }
  if (!anonymousId && !sessionId) {
    console.warn(`[CheckoutExperiment] ${eventName} has no analytics visitor identifier.`);
    return Promise.resolve(false);
  }
  return fetch('/api/analytics/track', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    keepalive: true,
    body: JSON.stringify({
      eventName,
      properties: {
        experimentId: assignment.experimentId,
        variant: assignment.variant,
        ...details
      },
      pageUrl: window.location.pathname,
      ...(sessionId ? { sessionId } : {}),
      ...(anonymousId ? { anonymousId } : {})
    })
  }).then(response => {
    if (!response.ok) {
      console.warn(`[CheckoutExperiment] ${eventName} telemetry was not recorded.`);
      return false;
    }
    return true;
  }).catch(error => {
    console.warn(`[CheckoutExperiment] ${eventName} telemetry was not recorded:`, error);
    return false;
  });
}
