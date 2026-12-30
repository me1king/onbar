export interface PublicLaunchGate {
  active: boolean;
  releaseAt: string | null;
}

const launchGateExemptPaths = [
  '/tickets/confirmation',
  '/merchant/onboarding',
  '/merchant/documents',
  '/api/merchant-applications',
  '/api/merchant-onboarding-invite',
  '/rider',
  '/api/rider',
  '/api/mpesa/rider-delivery-callback',
  '/launch-countdown',
  '/api/settings',
  '/api/ticketing/wallet',
  '/api/ticketing/email',
  '/api/ticketing/message',
  '/api/ticketing/theme',
  '/api/payhero/ticketing',
  '/api/paystack/webhook',
  '/api/webhooks',
  '/api/health',
  '/api/ready',
  '/api/public-launch-gate',
  '/auth/reset-password',
  '/api/cron/payment-reconciliation',
  '/api/admin',
  '/checkout',
  '/split-pay',
  '/api/checkout',
  '/api/loyalty/config',
  '/api/merchant/offer-codes/validate',
  '/api/profile/checkout-details',
  '/api/tag-treat/rewards/validate',
  '/api/orders/status',
  '/api/member/loyalty',
  '/api/paystack/verify-order',
  '/api/payhero/orders/webhook',
  '/api/mpesa/orders/webhook',
  '/api/split-pay',
  '/api/payhero/split-orders/webhook',
  '/api/mpesa/split/webhook'
];

function matchesPath(pathname: string, path: string) {
  return pathname === path || pathname.startsWith(`${path}/`);
}

export function isPublicLaunchGateExemptPath(pathname: string): boolean {
  return launchGateExemptPaths.some(path => matchesPath(pathname, path))
    || pathname === '/lord'
    || pathname.startsWith('/lord/')
    || pathname === '/admin'
    || pathname.startsWith('/admin/')
    || pathname === '/supplier'
    || pathname.startsWith('/supplier/');
}

export function isPublicSiteLocked(
  gate: PublicLaunchGate | null,
  now = Date.now()
): boolean {
  if (!gate?.active) return false;
  if (!gate.releaseAt) return true;
  const releaseAt = Date.parse(gate.releaseAt);
  return Number.isNaN(releaseAt) || releaseAt > now;
}

export function parsePublicLaunchGate(value: unknown): PublicLaunchGate | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const candidate = value as Record<string, unknown>;
  if (typeof candidate.active !== 'boolean') return null;
  if (candidate.releaseAt !== null && typeof candidate.releaseAt !== 'string') return null;
  if (typeof candidate.releaseAt === 'string' && Number.isNaN(Date.parse(candidate.releaseAt))) return null;
  return { active: candidate.active, releaseAt: candidate.releaseAt as string | null };
}
