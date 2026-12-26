import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCampaignTrackingLink,
  normalizeCampaignLabel,
  resolveCampaignAttribution,
  summarizeCampaignPerformance
} from '../lib/campaignAttribution.mjs';

test('campaign labels are normalized and email or phone data is rejected', () => {
  assert.equal(normalizeCampaignLabel('Instagram Creator / Jane'), 'instagram-creator-jane');
  assert.equal(normalizeCampaignLabel('customer@example.com'), null);
  assert.equal(normalizeCampaignLabel('+254 712 345 678'), null);
  assert.equal(normalizeCampaignLabel('712345678'), null);
});

test('first campaign attribution persists across navigation and later tagged links', () => {
  const saved = {
    source: 'creator-jane',
    medium: 'creator',
    campaign: 'summer-launch',
    id: 'creator-jane-1',
    content: 'story'
  };
  const directNavigation = resolveCampaignAttribution(new URLSearchParams(), saved);
  assert.deepEqual(directNavigation, saved);

  const paidLink = resolveCampaignAttribution(new URLSearchParams(
    'utm_source=meta_ads&utm_medium=paid_social&utm_campaign=summer-launch&utm_content=video_a'
  ), saved);
  assert.deepEqual(paidLink, saved);
  const untaggedSession = resolveCampaignAttribution(new URLSearchParams(
    'utm_source=meta_ads&utm_medium=paid_social&utm_campaign=summer-launch&utm_content=video_a'
  ), { source: 'instagram', medium: 'referral', campaign: 'direct' });
  assert.equal(untaggedSession.source, 'meta_ads');
});

test('campaign attribution drops personal values from all UTM labels', () => {
  const result = resolveCampaignAttribution(new URLSearchParams(
    'utm_source=customer%40example.com&utm_medium=creator&utm_campaign=summer-launch&utm_id=0712345678'
  ));
  assert.equal(result.source, 'direct');
  assert.equal(result.id, null);
  assert.equal(result.campaign, 'summer-launch');
});

test('campaign tracking links remain same-site and use normalized keys', () => {
  const link = buildCampaignTrackingLink({
    origin: 'https://onbar.example',
    destination: '/find-your-pour',
    source: 'Creator Jane',
    medium: 'Creator',
    campaign: 'Summer Launch',
    content: 'IG Story'
  });
  const url = new URL(link);
  assert.equal(url.origin, 'https://onbar.example');
  assert.equal(url.searchParams.get('utm_source'), 'creator-jane');
  assert.equal(url.searchParams.get('utm_medium'), 'creator');
  assert.equal(url.searchParams.get('utm_campaign'), 'summer-launch');
  assert.throws(() => buildCampaignTrackingLink({
    origin: 'https://onbar.example',
    destination: '//attacker.example',
    source: 'meta',
    medium: 'paid',
    campaign: 'launch'
  }));
  assert.throws(() => buildCampaignTrackingLink({
    origin: 'https://onbar.example',
    destination: '/',
    source: 'customer@example.com',
    medium: 'creator',
    campaign: 'launch'
  }));
});

test('campaign results include only consented sessions and completed orders, and prorate spend', () => {
  const report = summarizeCampaignPerformance([
    { id: 's1', source_channel: 'Campaign: meta_ads', attribution_medium: 'paid_social', campaign_id: 'launch', analytics_consent: true },
    ...Array.from({ length: 4 }, (_, index) => ({
      id: `s${index + 2}`, source_channel: 'meta_ads', attribution_medium: 'paid_social', campaign_id: 'launch', analytics_consent: true
    })),
    ...Array.from({ length: 5 }, (_, index) => ({
      id: `creator-${index}`, source_channel: 'creator-jane', attribution_medium: 'creator', campaign_id: 'launch', analytics_consent: true
    })),
    { id: 's10', source_channel: 'meta_ads', attribution_medium: 'paid_social', campaign_id: 'launch', analytics_consent: false }
  ], [
    { id: 1, session_id: 's1', total_price: 1200, status: 'delivered', created_at: '2026-06-20T12:00:00.000Z' },
    { id: 2, session_id: 's1', total_price: 400, status: 'pending', created_at: '2026-06-20T12:00:00.000Z' },
    { id: 3, session_id: 's10', total_price: 900, status: 'paid', created_at: '2026-06-20T12:00:00.000Z' },
    { id: 4, session_id: 's1', total_price: 700, status: 'paid', created_at: '2026-05-20T12:00:00.000Z' }
  ], [
    { source: 'meta_ads', medium: 'paid_social', campaign: 'launch', spend_ksh: 300, period_start: '2026-06-01', period_end: '2026-06-30' },
    { source: 'creator-jane', medium: 'creator', campaign: 'launch', spend_ksh: 100, period_start: '2026-06-01', period_end: '2026-06-30' }
  ], '2026-06-16', '2026-06-30');

  const paid = report.campaigns.find(row => row.source === 'meta_ads');
  assert.equal(paid.sessions, 5);
  assert.equal(paid.orders, 1);
  assert.equal(paid.revenue, 1200);
  assert.equal(paid.spend, 150);
  assert.equal(paid.roas, 8);
  assert.equal(report.totals.orders, 1);
  assert.equal(report.totals.revenue, 1200);
});

test('campaigns below the five-session audience threshold are suppressed', () => {
  const report = summarizeCampaignPerformance(
    Array.from({ length: 4 }, (_, index) => ({
      id: `small-${index}`,
      source_channel: 'creator-small',
      attribution_medium: 'creator',
      campaign_id: 'launch',
      analytics_consent: true
    })),
    [],
    [{ source: 'creator-small', medium: 'creator', campaign: 'launch', spend_ksh: 100, period_start: '2026-06-01', period_end: '2026-06-30' }],
    '2026-06-01',
    '2026-06-30'
  );

  assert.deepEqual(report.campaigns, []);
  assert.equal(report.totals.sessions, 0);
  assert.equal(report.totals.spend, 0);
});
