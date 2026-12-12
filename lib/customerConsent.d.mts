export interface CustomerAnalyticsConsentRecord {
  analytics?: unknown;
}

export interface CustomerAnalyticsSessionConsent {
  analytics_consent?: unknown;
  analytics_consent_updated_at?: string | null;
  created_at: string;
}

export function latestSessionConsent<T extends CustomerAnalyticsSessionConsent>(
  sessions: T[]
): T | null;

export function analyticsConsentGranted(
  consent: CustomerAnalyticsConsentRecord | null,
  sessions: CustomerAnalyticsSessionConsent[]
): boolean;
