import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { verifySessionCookie } from '@/lib/adminAuth';
import { isSameOriginRequest } from '@/lib/adminAccess.server';
import {
  DEFAULT_MERCHANT_BILLING_COPY,
  MERCHANT_TRIAL_DAYS,
  normalizeMerchantBillingCopy
} from '@/lib/merchantBilling';

export const dynamic = 'force-dynamic';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

async function getAuthorizedDatabase() {
  const cookieStore = await cookies();
  const session = await verifySessionCookie(cookieStore.get('admin_session')?.value);
  if (!session) return { response: NextResponse.json({ error: 'Admin access required.' }, { status: 401 }) };
  if (!['owner', 'admin'].includes(session.role.toLowerCase())
    && session.permissions.can_manage_settings !== true) {
    return { response: NextResponse.json({ error: 'Merchant pilot management access required.' }, { status: 403 }) };
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceKey) {
    return { response: NextResponse.json({ error: 'Merchant pilot database access is not configured.' }, { status: 503 }) };
  }
  const actor = session.email?.trim();
  if (!actor) {
    return { response: NextResponse.json({ error: 'Your admin identity is unavailable. Sign in again before making a change.' }, { status: 403 }) };
  }
  return {
    database: createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } }),
    actor
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !datePattern.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function errorResponse(message: string, error: { code?: string; message: string }) {
  console.error(`[MerchantPilotAdmin] ${message}:`, error);
  if (['42P01', 'PGRST202', 'PGRST205', '42883'].includes(error.code || '')) {
    return NextResponse.json({
      error: 'Pilot management schema is not installed. Run supabase/MERCHANT_PILOT_BILLING_MIGRATION.sql after the merchant operations migrations.'
    }, { status: 503 });
  }
  if (error.message === 'Invalid pilot offer terms.') {
    return NextResponse.json({
      error: 'The database is rejecting the current 35-day pilot terms. Apply the latest supabase/MERCHANT_PILOT_BILLING_MIGRATION.sql to the Supabase project used by this app, then retry.'
    }, { status: 503 });
  }
  const notFound = /not found/i.test(error.message);
  const conflict = error.code === '23505'
    || /already has an open|transition is not permitted|only approved merchants|only pending invoices|only for active pilots|before the agreed trial|overlaps an existing|no monthly charge/i.test(error.message);
  const invalid = /invalid|confirm that|note of at least|reference and method|period and due date|invoice amount|one-calendar-month/i.test(error.message);
  return NextResponse.json({
    error: error.code === '23505' && /paid_reference/i.test(error.message)
      ? 'This payment reference is already recorded against another invoice.'
      : conflict || invalid ? error.message : message
  }, { status: notFound ? 404 : conflict ? 409 : invalid ? 400 : 503 });
}

export async function GET() {
  const access = await getAuthorizedDatabase();
  if ('response' in access) return access.response;

  const [enrollmentsResult, invoicesResult, merchantsResult, eventsResult, reviewsResult, billingConfigResult] = await Promise.all([
    access.database.from('merchant_pilot_enrollments').select('*').order('created_at', { ascending: false }).limit(500),
    access.database.from('merchant_pilot_invoices').select('*').order('created_at', { ascending: false }).limit(1000),
    access.database.from('merchant_applications')
      .select('id, merchant_code, business_name, business_type, email, phone, county, town, status')
      .order('business_name', { ascending: true })
      .limit(1000),
    access.database.from('merchant_pilot_events').select('*').order('created_at', { ascending: false }).limit(2000),
    access.database.from('merchant_pilot_weekly_reviews').select('*').order('submitted_at', { ascending: false }).limit(2000),
    access.database.from('settings').select('value').eq('key', 'merchant_billing_config').maybeSingle()
  ]);
  if (enrollmentsResult.error) return errorResponse('Pilot enrollments could not be loaded', enrollmentsResult.error);
  if (invoicesResult.error) return errorResponse('Pilot invoices could not be loaded', invoicesResult.error);
  if (eventsResult.error) return errorResponse('Pilot audit events could not be loaded', eventsResult.error);
  if (reviewsResult.error) return errorResponse('Weekly merchant feedback could not be loaded', reviewsResult.error);
  if (billingConfigResult.error) {
    console.error('[MerchantPilotAdmin] Merchant plan pricing could not be loaded:', billingConfigResult.error);
    return NextResponse.json({ error: 'Merchant plan pricing could not be loaded.' }, { status: 503 });
  }
  if (merchantsResult.error) {
    console.error('[MerchantPilotAdmin] Approved merchants could not be loaded:', merchantsResult.error);
    return NextResponse.json({ error: 'Approved merchants could not be loaded.' }, { status: 503 });
  }

  return NextResponse.json({
    enrollments: enrollmentsResult.data || [],
    invoices: invoicesResult.data || [],
    events: eventsResult.data || [],
    reviews: reviewsResult.data || [],
    merchants: merchantsResult.data || [],
    planMonthlyPricesKes: normalizeMerchantBillingCopy(
      billingConfigResult.data?.value ?? DEFAULT_MERCHANT_BILLING_COPY
    ).planMonthlyPricesKes
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Request origin could not be verified.' }, { status: 403 });
  }
  const access = await getAuthorizedDatabase();
  if ('response' in access) return access.response;

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!isRecord(parsed)) throw new Error();
    body = parsed;
  } catch {
    return NextResponse.json({ error: 'Send a valid pilot management action.' }, { status: 400 });
  }

  if (body.action === 'create_offer') {
    if (
      typeof body.applicationId !== 'string'
      || !uuidPattern.test(body.applicationId)
      || !['starter', 'growth', 'multi_location'].includes(String(body.plan))
      || typeof body.monthlyFeeKes !== 'number'
      || !Number.isSafeInteger(body.monthlyFeeKes)
      || typeof body.onboardingFeeKes !== 'number'
      || !Number.isSafeInteger(body.onboardingFeeKes)
      || typeof body.monthlyDiscountPercent !== 'number'
      || !Number.isSafeInteger(body.monthlyDiscountPercent)
      || typeof body.trialDays !== 'number'
      || !Number.isSafeInteger(body.trialDays)
      || (body.monthlyFeeKes as number) < 0
      || (body.monthlyFeeKes as number) > 10_000_000
      || (body.onboardingFeeKes as number) < 0
      || (body.onboardingFeeKes as number) > 10_000_000
      || (body.monthlyDiscountPercent as number) < 0
      || (body.monthlyDiscountPercent as number) > 100
      || body.trialDays !== MERCHANT_TRIAL_DAYS
      || (body.note !== undefined && (typeof body.note !== 'string' || body.note.trim().length > 1000))
    ) {
      return NextResponse.json({ error: 'Choose an approved merchant and enter valid pilot terms.' }, { status: 400 });
    }

    const { error } = await access.database.rpc('create_merchant_pilot_offer', {
      p_application_id: body.applicationId,
      p_plan: body.plan,
      p_monthly_fee_kes: body.monthlyFeeKes,
      p_onboarding_fee_kes: body.onboardingFeeKes,
      p_monthly_discount_percent: body.monthlyDiscountPercent,
      p_trial_days: MERCHANT_TRIAL_DAYS,
      p_offer_note: typeof body.note === 'string' ? body.note.trim() : null,
      p_actor: access.actor
    });
    if (error) return errorResponse('Pilot offer could not be created', error);
    return NextResponse.json({ ok: true }, { status: 201 });
  }

  if (body.action === 'activate' || body.action === 'complete' || body.action === 'cancel') {
    if (
      typeof body.enrollmentId !== 'string'
      || !uuidPattern.test(body.enrollmentId)
      || (body.note !== undefined && typeof body.note !== 'string')
      || (body.action === 'cancel'
        && (typeof body.note !== 'string' || body.note.trim().length < 5 || body.note.length > 1000))
      || (body.note !== undefined && typeof body.note === 'string' && body.note.length > 1000)
    ) {
      return NextResponse.json({ error: 'Confirm merchant acceptance or provide a review note of at least five characters.' }, { status: 400 });
    }
    const { error } = await access.database.rpc('manage_merchant_pilot_enrollment', {
      p_enrollment_id: body.enrollmentId,
      p_action: body.action,
      p_note: typeof body.note === 'string' ? body.note.trim() : null,
      p_actor: access.actor,
      p_merchant_accepted: false
    });
    if (error) return errorResponse('Pilot status could not be updated', error);
    return NextResponse.json({ ok: true });
  }

  if (body.action === 'create_invoice') {
    if (
      typeof body.enrollmentId !== 'string'
      || !uuidPattern.test(body.enrollmentId)
      || !validDate(body.dueDate)
      || !validDate(body.periodStart)
      || !validDate(body.periodEnd)
      || body.periodEnd < body.periodStart
    ) {
      return NextResponse.json({ error: 'Enter a valid invoice due date and billing period.' }, { status: 400 });
    }
    const { error } = await access.database.rpc('create_merchant_pilot_invoice', {
      p_enrollment_id: body.enrollmentId,
      p_due_date: body.dueDate,
      p_period_start: body.periodStart,
      p_period_end: body.periodEnd,
      p_actor: access.actor
    });
    if (error) return errorResponse('Subscription invoice could not be created', error);
    return NextResponse.json({ ok: true }, { status: 201 });
  }

  if (body.action === 'mark_paid' || body.action === 'waive' || body.action === 'void') {
    if (
      typeof body.invoiceId !== 'string'
      || !uuidPattern.test(body.invoiceId)
      || (body.action === 'mark_paid'
        && (typeof body.reference !== 'string' || body.reference.trim().length < 3 || body.reference.length > 100
          || !['mpesa', 'bank', 'cash', 'other'].includes(String(body.method))))
      || (['waive', 'void'].includes(String(body.action))
        && (typeof body.note !== 'string' || body.note.trim().length < 5 || body.note.length > 1000))
    ) {
      return NextResponse.json({ error: 'Record a valid payment reference and method, or provide a reason to waive or void.' }, { status: 400 });
    }
    const { error } = await access.database.rpc('manage_merchant_pilot_invoice', {
      p_invoice_id: body.invoiceId,
      p_action: body.action,
      p_reference: typeof body.reference === 'string' ? body.reference.trim() : null,
      p_method: typeof body.method === 'string' ? body.method : null,
      p_note: typeof body.note === 'string' ? body.note.trim() : null,
      p_actor: access.actor
    });
    if (error) return errorResponse('Pilot invoice could not be updated', error);
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: 'Unsupported pilot management action.' }, { status: 400 });
}
