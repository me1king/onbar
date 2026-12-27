import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { createClient } from '@supabase/supabase-js';
import { verifySessionCookie } from '@/lib/adminAuth';
import { isSameOriginRequest } from '@/lib/adminAccess.server';
import { buildMerchantPricingOutcomes } from '@/lib/merchantPricingOutcomes.mjs';

export const dynamic = 'force-dynamic';

const datePattern = /^\d{4}-\d{2}-\d{2}$/;

async function getAuthorizedDatabase() {
  const cookieStore = await cookies();
  const session = await verifySessionCookie(cookieStore.get('admin_session')?.value);
  if (!session) return { response: NextResponse.json({ error: 'Admin access required.' }, { status: 401 }) };
  if (!['owner', 'admin'].includes(session.role.toLowerCase())
    && session.permissions.can_manage_settings !== true) {
    return { response: NextResponse.json({ error: 'Merchant funnel analytics access required.' }, { status: 403 }) };
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceKey) {
    return { response: NextResponse.json({ error: 'Merchant analytics database access is not configured.' }, { status: 503 }) };
  }
  return {
    database: createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } }),
    actor: session.email || session.role
  };
}

function isMissingSchema(error: { code?: string; message?: string }) {
  return ['42P01', '42703', 'PGRST202', 'PGRST204', 'PGRST205', '42883'].includes(error.code || '')
    || /schema cache|merchant_onboarding_funnel|merchant_acquisition_campaign_spend|merchant_local_demand/i.test(error.message || '');
}

function failed(message: string, error: { code?: string; message?: string }) {
  console.error(`[MerchantOnboardingFunnel] ${message}:`, error);
  return NextResponse.json({
    error: isMissingSchema(error)
      ? 'Merchant growth reporting is not installed yet. Apply supabase/MERCHANT_ONBOARDING_GROWTH_MIGRATION.sql and the merchant billing migration.'
      : message
  }, { status: 503 });
}

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !datePattern.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export async function GET(request: Request) {
  const access = await getAuthorizedDatabase();
  if ('response' in access) return access.response;
  const requestedDays = Number(new URL(request.url).searchParams.get('days') || 30);
  const days = Number.isInteger(requestedDays) ? Math.max(1, Math.min(90, requestedDays)) : 30;
  const { data: funnel, error: funnelError } = await access.database.rpc('merchant_onboarding_funnel_summary', {
    p_days: days
  });
  if (funnelError) return failed('Privacy-consented onboarding funnel data could not be loaded.', funnelError);

  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const { data: applications, error: applicationsError } = await access.database
    .from('merchant_applications')
    .select('id,status,submitted_at,acquisition_source,acquisition_campaign')
    .gte('submitted_at', since)
    .order('submitted_at', { ascending: false })
    .limit(5000);
  if (applicationsError) return failed('Merchant application outcomes could not be loaded.', applicationsError);

  const applicationIds = (applications || []).map(application => application.id as string);
  const [deliveryResult, spendResult, enrollmentResult] = await Promise.all([
    applicationIds.length
      ? access.database.from('merchant_fulfillment_events')
        .select('application_id,occurred_at')
        .in('application_id', applicationIds)
        .eq('event_type', 'delivered')
        .order('occurred_at', { ascending: true })
        .limit(20_000)
      : Promise.resolve({ data: [], error: null }),
    access.database.from('merchant_acquisition_campaign_spend')
      .select('campaign_name,source,spend_kes,period_start,period_end')
      .order('updated_at', { ascending: false })
      .limit(500),
    applicationIds.length
      ? access.database.from('merchant_pilot_enrollments')
        .select('id,application_id,plan,monthly_fee_kes,onboarding_fee_kes,monthly_discount_percent,trial_days,status,merchant_accepted_at')
        .in('application_id', applicationIds)
        .limit(5000)
      : Promise.resolve({ data: [], error: null })
  ]);
  if (deliveryResult.error) return failed('First-order activation timing could not be loaded.', deliveryResult.error);
  if (spendResult.error) return failed('Campaign acquisition spend could not be loaded.', spendResult.error);
  if (enrollmentResult.error) return failed('Merchant pricing outcomes could not be loaded.', enrollmentResult.error);

  const enrollmentIds = (enrollmentResult.data || []).map(enrollment => enrollment.id as string);
  const { data: invoices, error: invoicesError } = enrollmentIds.length
    ? await access.database.from('merchant_pilot_invoices')
      .select('enrollment_id,amount_kes,status')
      .in('enrollment_id', enrollmentIds)
      .eq('status', 'paid')
      .limit(10000)
    : { data: [], error: null };
  if (invoicesError) return failed('Paid merchant plan and pilot outcomes could not be loaded.', invoicesError);

  const firstDeliveryByApplication = new Map<string, string>();
  for (const event of deliveryResult.data || []) {
    const id = event.application_id as string;
    if (!firstDeliveryByApplication.has(id)) firstDeliveryByApplication.set(id, event.occurred_at as string);
  }
  const applicationDurations = (applications || []).flatMap(application => {
    const deliveredAt = firstDeliveryByApplication.get(application.id as string);
    if (!deliveredAt) return [];
    const minutes = (Date.parse(deliveredAt) - Date.parse(application.submitted_at as string)) / 60_000;
    return Number.isFinite(minutes) && minutes >= 0 ? [minutes] : [];
  }).sort((left, right) => left - right);
  const medianMinutesToFirstOrder = applicationDurations.length
    ? Math.round(applicationDurations[Math.floor((applicationDurations.length - 1) / 2)])
    : null;

  const outcomesByCampaign = new Map<string, {
    source: string;
    campaign: string;
    attributedApplications: number;
    approvedMerchants: number;
    paidRevenueKes: number;
  }>();
  for (const application of applications || []) {
    const campaign = application.acquisition_campaign as string | null;
    if (!campaign) continue;
    const source = application.acquisition_source as string | null || 'unknown';
    const key = `${source}:${campaign}`;
    const current = outcomesByCampaign.get(key) || {
      source,
      campaign,
      attributedApplications: 0,
      approvedMerchants: 0,
      paidRevenueKes: 0
    };
    current.attributedApplications += 1;
    if (application.status === 'approved') current.approvedMerchants += 1;
    outcomesByCampaign.set(key, current);
  }
  const campaignByApplication = new Map<string, string>();
  for (const application of applications || []) {
    if (!application.acquisition_campaign) continue;
    campaignByApplication.set(application.id as string,
      `${application.acquisition_source || 'unknown'}:${application.acquisition_campaign}`);
  }
  const enrollmentById = new Map((enrollmentResult.data || []).map(enrollment => [
    enrollment.id as string,
    enrollment
  ]));
  const pricingOutcomes = buildMerchantPricingOutcomes(enrollmentResult.data || [], invoices || []);
  for (const invoice of invoices || []) {
    const enrollmentId = invoice.enrollment_id as string;
    const enrollment = enrollmentById.get(enrollmentId);
    const applicationId = enrollment?.application_id as string | undefined;
    const campaignKey = applicationId ? campaignByApplication.get(applicationId) : undefined;
    const outcome = campaignKey ? outcomesByCampaign.get(campaignKey) : undefined;
    if (outcome) outcome.paidRevenueKes += Number(invoice.amount_kes) || 0;
  }

  const spendByCampaign = new Map((spendResult.data || []).map(entry => [
    `${entry.source}:${entry.campaign_name}`,
    {
      spendKes: Number(entry.spend_kes),
      periodStart: entry.period_start,
      periodEnd: entry.period_end
    }
  ]));
  const campaignSessions = Array.isArray((funnel as Record<string, unknown> | null)?.campaigns)
    ? (funnel as { campaigns: Array<Record<string, unknown>> }).campaigns
    : [];
  const campaignKeys = new Set([...outcomesByCampaign.keys(), ...spendByCampaign.keys()]);
  const campaigns = [...campaignKeys].map(key => {
    const outcome = outcomesByCampaign.get(key);
    const spend = spendByCampaign.get(key);
    const session = campaignSessions.find(item => `${item.source || 'unknown'}:${item.campaign}` === key);
    return {
      source: outcome?.source || key.split(':', 1)[0],
      campaign: outcome?.campaign || key.slice(key.indexOf(':') + 1),
      eligibilitySessions: Number(session?.eligibility_sessions || 0),
      applicationStarts: Number(session?.application_starts || 0),
      consentedSubmissions: Number(session?.application_submissions || 0),
      attributedApplications: outcome?.attributedApplications || 0,
      approvedMerchants: outcome?.approvedMerchants || 0,
      paidRevenueKes: outcome?.paidRevenueKes || 0,
      spendKes: spend?.spendKes ?? null,
      spendPeriod: spend ? { start: spend.periodStart, end: spend.periodEnd } : null,
      costPerAttributedApplicationKes: spend && outcome?.attributedApplications
        ? Math.round(spend.spendKes / outcome.attributedApplications)
        : null,
      paidRevenueToSpendRatio: spend && spend.spendKes > 0
        ? Number(((outcome?.paidRevenueKes || 0) / spend.spendKes).toFixed(2))
        : null
    };
  }).sort((left, right) => left.campaign.localeCompare(right.campaign));

  const statusCounts = (applications || []).reduce<Record<string, number>>((counts, application) => {
    const status = application.status as string;
    counts[status] = (counts[status] || 0) + 1;
    return counts;
  }, {});
  const deliveredMerchantCount = new Set(firstDeliveryByApplication.keys()).size;

  return NextResponse.json({
    days,
    funnel,
    applicationOutcomes: {
      submitted: applications?.length || 0,
      byStatus: statusCounts,
      deliveredMerchants: deliveredMerchantCount,
      medianMinutesToFirstDeliveredOrder: medianMinutesToFirstOrder,
      sampleSizeLimited: (applications || []).length >= 5000
    },
    campaigns,
    pricingSampleLimited: (enrollmentResult.data || []).length >= 5000 || (invoices || []).length >= 10000,
    pricingOutcomes
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  }
  const access = await getAuthorizedDatabase();
  if ('response' in access) return access.response;

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Provide valid campaign spend details.' }, { status: 400 });
  }
  const campaignName = body.campaignName;
  const source = body.source;
  const spendKes = body.spendKes;
  if (typeof campaignName !== 'string' || !/^[A-Za-z0-9_.-]{1,100}$/.test(campaignName)
    || typeof source !== 'string' || !/^[A-Za-z0-9_.-]{1,60}$/.test(source)
    || typeof spendKes !== 'number' || !Number.isFinite(spendKes) || spendKes < 0 || spendKes > 1_000_000_000
    || !validDate(body.periodStart) || !validDate(body.periodEnd) || body.periodEnd < body.periodStart) {
    return NextResponse.json({
      error: 'Use a campaign/source key, a valid non-negative KSh spend, and a valid reporting period.'
    }, { status: 400 });
  }

  const { error } = await access.database.from('merchant_acquisition_campaign_spend').upsert({
    campaign_name: campaignName,
    source,
    spend_kes: spendKes,
    period_start: body.periodStart,
    period_end: body.periodEnd,
    updated_by: access.actor,
    updated_at: new Date().toISOString()
  }, { onConflict: 'source,campaign_name' });
  if (error) return failed('Campaign spend could not be saved.', error);
  return NextResponse.json({ saved: true }, {
    headers: { 'Cache-Control': 'private, no-store, max-age=0' }
  });
}
