export function latestSessionConsent(sessions) {
  return [...sessions].sort((left, right) =>
    new Date(right.analytics_consent_updated_at || right.created_at).getTime()
      - new Date(left.analytics_consent_updated_at || left.created_at).getTime()
  )[0] || null;
}

export function analyticsConsentGranted(consent, sessions) {
  if (typeof consent?.analytics === 'boolean') return consent.analytics;
  return latestSessionConsent(sessions)?.analytics_consent === true;
}
