import assert from 'node:assert/strict';
import test from 'node:test';
import { analyticsConsentGranted, latestSessionConsent } from '../lib/customerConsent.mjs';

test('latest explicit session consent is used when no account consent record exists', () => {
  const sessions = [
    { created_at: '2026-12-02T10:00:00Z', analytics_consent_updated_at: '2026-12-02T10:00:00Z', analytics_consent: true },
    { created_at: '2026-12-03T10:00:00Z', analytics_consent_updated_at: '2026-12-04T10:00:00Z', analytics_consent: false }
  ];

  assert.equal(analyticsConsentGranted(null, sessions), false);
  assert.equal(latestSessionConsent(sessions), sessions[1]);
});

test('revocation timestamp takes priority over a newer session start timestamp', () => {
  const sessions = [
    { created_at: '2026-12-04T10:00:00Z', analytics_consent_updated_at: '2026-12-04T10:00:00Z', analytics_consent: true },
    { created_at: '2026-12-05T10:00:00Z', analytics_consent_updated_at: '2026-12-03T10:00:00Z', analytics_consent: false }
  ];

  assert.equal(analyticsConsentGranted(null, sessions), true);
});

test('an account consent choice overrides historical session choices', () => {
  const sessions = [
    { created_at: '2026-12-02T10:00:00Z', analytics_consent: true }
  ];

  assert.equal(analyticsConsentGranted({ analytics: false }, sessions), false);
  assert.equal(analyticsConsentGranted({ analytics: true }, []), true);
});

test('analytics stays disabled when there is no recorded consent', () => {
  assert.equal(analyticsConsentGranted(null, []), false);
});
