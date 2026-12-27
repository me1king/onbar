import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { isSameOriginRequest } from '@/lib/adminAccess.server';
import { getMerchantPlanAccess } from '@/lib/merchantPlanAccess.server';
import { assertPayHeroOrderPaymentConfiguration, initializePayHeroOrderPayment } from '@/lib/payheroOrders.server';
import { normalizeTicketPhoneNumber } from '@/lib/ticketing/phone';
import { getPublicBaseUrl } from '@/lib/utils';
import { normalizeMerchantBillingCopy } from '@/lib/merchantBilling';

export const dynamic = 'force-dynamic';
const APPLICATION_FIELDS = 'id,business_name,trading_name,business_type,status';
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function getConfiguration() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const publicKey = (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )?.trim();
  return url && serviceKey && publicKey ? { url, serviceKey, publicKey } : null;
}

function missingOwnerLinkColumn(error: { code?: string; message?: string }) {
  return error.code === '42703'
    || error.code === 'PGRST204'
    || /account_user_id/i.test(error.message || '');
}

function serviceUnavailable(message: string, error: { code?: string; message?: string }) {
  console.error(`[MerchantBilling] ${message}:`, error);
  const migrationMissing = ['42P01', '42883', 'PGRST202', 'PGRST205'].includes(error.code || '')
    || /merchant_pilot_|merchant_subscription_payment_attempts|purchase_merchant_subscription_with_configured_price|schema cache/i.test(error.message || '');
  return NextResponse.json({
    error: migrationMissing
      ? 'Merchant billing is not installed yet. OnlineBar must apply the account-link, pilot billing, subscription-payment, self-service subscription, admin settings, and merchant plan pricing migrations in order.'
      : message
  }, { status: 503, headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}

async function getOwnedApprovedApplications(
  database: SupabaseClient,
  userId: string,
  email: string
) {
  const byId = await database.from('merchant_applications')
    .select(APPLICATION_FIELDS)
    .eq('account_user_id', userId)
    .eq('status', 'approved')
    .limit(100);
  if (byId.error && !missingOwnerLinkColumn(byId.error)) {
    return { applications: null, error: byId.error };
  }
  if (byId.error) {
    console.warn('[MerchantBilling] Owner account-link migration is not installed; using the verified account email for lookup.');
  }

  const emailPattern = email.replace(/[\\%_]/g, '\\$&');
  const byEmail = await database.from('merchant_applications')
    .select(APPLICATION_FIELDS)
    .ilike('email', emailPattern)
    .eq('status', 'approved')
    .limit(100);
  if (byEmail.error) return { applications: null, error: byEmail.error };

  const applications = new Map<string, {
    id: string;
    business_name: string;
    trading_name: string | null;
    business_type: string;
    status: string;
  }>();
  for (const application of [...(byId.data || []), ...(byEmail.data || [])]) {
    applications.set(application.id, application);
  }
  return { applications: [...applications.values()], error: null };
}

export async function GET(request: Request) {
  const configuration = getConfiguration();
  if (!configuration) {
    return NextResponse.json({ error: 'Merchant billing is not configured.' }, { status: 503 });
  }
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return NextResponse.json({ error: 'Sign in to view your merchant billing.' }, { status: 401 });

  const auth = createClient(configuration.url, configuration.publicKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  const { data: authResult, error: authError } = await auth.auth.getUser(token);
  const user = authResult.user;
  const email = user?.email?.trim().toLowerCase();
  if (authError || !user || !email || !(user.email_confirmed_at || user.confirmed_at)) {
    return NextResponse.json({ error: 'Sign in with the verified owner account for your approved merchant location.' }, { status: 401 });
  }

  const database: SupabaseClient = createClient(configuration.url, configuration.serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  const { data: billingCopySetting, error: billingCopyError } = await database.from('settings')
    .select('value')
    .eq('key', 'merchant_billing_config')
    .maybeSingle();
  if (billingCopyError) return serviceUnavailable('Merchant plan descriptions could not be loaded.', billingCopyError);
  const merchantPlanCopy = normalizeMerchantBillingCopy(billingCopySetting?.value);
  const ownedResult = await getOwnedApprovedApplications(database, user.id, email);
  if (ownedResult.error) return serviceUnavailable('Your approved business locations could not be loaded.', ownedResult.error);
  const ownedApplications = ownedResult.applications || [];
  const applicationIds = ownedApplications.map(application => application.id);
  if (applicationIds.length === 0) {
    return NextResponse.json({
      locations: [],
      enrollments: [],
      invoices: [],
      reviews: [],
      paymentAttempts: [],
      planAccessByLocation: {},
      merchantPlanCopy
    }, {
      headers: { 'Cache-Control': 'private, no-store, max-age=0' }
    });
  }

  const { data: enrollments, error: enrollmentError } = await database
    .from('merchant_pilot_enrollments')
    .select('id,application_id,plan,monthly_fee_kes,onboarding_fee_kes,monthly_discount_percent,trial_days,status,merchant_accepted_at,activated_at,reviewed_at,created_at,created_by')
    .in('application_id', applicationIds)
    .order('created_at', { ascending: false })
    .limit(100);
  if (enrollmentError) {
    return serviceUnavailable('Your pilot offer could not be loaded.', enrollmentError);
  }
  const planAccessResults = await Promise.all(ownedApplications.map(async application => {
    try {
      return {
        applicationId: application.id,
        access: await getMerchantPlanAccess(database, application.id)
      };
    } catch (error) {
      return { applicationId: application.id, error };
    }
  }));
  const planAccessFailure = planAccessResults.find(result => 'error' in result);
  if (planAccessFailure && 'error' in planAccessFailure) {
    const error = planAccessFailure.error;
    return serviceUnavailable(
      'Your subscription feature access could not be loaded.',
      error instanceof Error ? { message: error.message } : { message: 'Plan access could not be verified.' }
    );
  }
  const planAccessByLocation = Object.fromEntries(planAccessResults.map(result => [
    result.applicationId,
    'access' in result ? result.access : null
  ]));

  const enrollmentIds = (enrollments || []).map(enrollment => enrollment.id);
  let invoices: Array<Record<string, unknown>> = [];
  let reviews: Array<Record<string, unknown>> = [];
  let paymentAttempts: Array<Record<string, unknown>> = [];
  if (enrollmentIds.length) {
    const [invoiceResult, reviewResult] = await Promise.all([
      database.from('merchant_pilot_invoices')
        .select('id,enrollment_id,invoice_number,invoice_type,amount_kes,due_date,period_start,period_end,status,payment_reference,payment_method,paid_at,note')
        .in('enrollment_id', enrollmentIds)
        .order('created_at', { ascending: false })
        .limit(500),
      database.from('merchant_pilot_weekly_reviews')
        .select('id,enrollment_id,review_week,overall_rating,worked_well,needs_fixing,would_add,would_remove,submitted_by,submitted_at')
        .in('enrollment_id', enrollmentIds)
        .order('submitted_at', { ascending: false })
        .limit(500)
    ]);
    if (invoiceResult.error) return serviceUnavailable('Your pilot invoices could not be loaded.', invoiceResult.error);
    if (reviewResult.error) return serviceUnavailable('Your weekly feedback could not be loaded.', reviewResult.error);
    invoices = invoiceResult.data || [];
    reviews = reviewResult.data || [];
    const invoiceIds = invoices.map(invoice => invoice.id);
    if (invoiceIds.length) {
      const { data: attempts, error: attemptsError } = await database
        .from('merchant_subscription_payment_attempts')
        .select('id,invoice_id,status,created_at,updated_at')
        .in('invoice_id', invoiceIds)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(500);
      if (attemptsError) return serviceUnavailable('Your M-Pesa payment attempts could not be loaded.', attemptsError);
      paymentAttempts = attempts || [];
    }
  }

  return NextResponse.json({
    locations: ownedApplications,
    enrollments: enrollments || [],
    invoices,
    reviews,
    paymentAttempts,
    planAccessByLocation,
    merchantPlanCopy
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  }
  const configuration = getConfiguration();
  if (!configuration) return NextResponse.json({ error: 'Merchant billing is not configured.' }, { status: 503 });
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return NextResponse.json({ error: 'Sign in to respond to your pilot offer.' }, { status: 401 });

  const auth = createClient(configuration.url, configuration.publicKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  const { data: authResult, error: authError } = await auth.auth.getUser(token);
  const user = authResult.user;
  const email = user?.email?.trim().toLowerCase();
  if (authError || !user || !email || !(user.email_confirmed_at || user.confirmed_at)) {
    return NextResponse.json({ error: 'Sign in with the verified owner account for your approved merchant location.' }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Send a valid merchant billing action.' }, { status: 400 });
  }

  if (body.action === 'purchase_subscription') {
    const applicationId = typeof body.applicationId === 'string' ? body.applicationId : '';
    const plan = typeof body.plan === 'string' ? body.plan : '';
    if (!uuidPattern.test(applicationId)
      || !['starter', 'growth', 'multi_location'].includes(plan)) {
      return NextResponse.json({ error: 'Choose an approved location and a valid subscription plan.' }, { status: 400 });
    }

    const database: SupabaseClient = createClient(configuration.url, configuration.serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false }
    });
    const ownedResult = await getOwnedApprovedApplications(database, user.id, email);
    if (ownedResult.error) return serviceUnavailable('Your approved business locations could not be loaded.', ownedResult.error);
    const application = (ownedResult.applications || []).find(item => item.id === applicationId);
    if (!application) return NextResponse.json({ error: 'That approved location is not linked to your verified owner account.' }, { status: 404 });

    const { data, error } = await database.rpc('purchase_merchant_subscription_with_configured_price', {
      p_application_id: applicationId,
      p_plan: plan,
      p_actor_user_id: user.id
    });
    if (error) {
      console.error('[MerchantBilling] Self-service subscription purchase failed:', error);
      if (error.code === '42501') {
        return NextResponse.json({ error: 'This subscription can only be purchased by the verified owner of the location.' }, { status: 403 });
      }
      if (error.code === 'P0001' || error.code === '22023') {
        return NextResponse.json({ error: error.message }, { status: 409 });
      }
      return serviceUnavailable('The subscription invoice could not be created.', error);
    }
    const invoice = Array.isArray(data) ? data[0] : data;
    if (!invoice || typeof invoice.id !== 'string' || typeof invoice.invoice_number !== 'string') {
      console.error('[MerchantBilling] Subscription invoice RPC returned an invalid result:', data);
      return NextResponse.json({ error: 'The subscription was selected, but its invoice could not be confirmed. Refresh billing before retrying.' }, { status: 503 });
    }
    return NextResponse.json({
      ok: true,
      invoice: {
        id: invoice.id,
        enrollment_id: invoice.enrollment_id,
        invoice_number: invoice.invoice_number,
        invoice_type: invoice.invoice_type,
        amount_kes: Number(invoice.amount_kes),
        due_date: invoice.due_date,
        period_start: invoice.period_start,
        period_end: invoice.period_end,
        status: invoice.status,
        payment_reference: invoice.payment_reference,
        payment_method: invoice.payment_method,
        note: invoice.note
      }
    }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  }

  if (body.action === 'pay_invoice') {
    const invoiceId = typeof body.invoiceId === 'string' ? body.invoiceId : '';
    const phoneInput = typeof body.phone === 'string' ? body.phone.trim() : '';
    const phone = normalizeTicketPhoneNumber(phoneInput);
    if (!uuidPattern.test(invoiceId) || !phone || !/^\+254[17]\d{8}$/.test(phone)) {
      return NextResponse.json({ error: 'Choose a pending invoice and enter a valid Kenyan M-Pesa number.' }, { status: 400 });
    }
    try {
      assertPayHeroOrderPaymentConfiguration();
    } catch (error) {
      console.error('[MerchantBilling] PayHero subscription payments are not configured:', error);
      return NextResponse.json({ error: 'Online M-Pesa billing is not configured. Contact OnlineBar to pay this invoice.' }, { status: 503 });
    }

    const database: SupabaseClient = createClient(configuration.url, configuration.serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false }
    });
    const ownedResult = await getOwnedApprovedApplications(database, user.id, email);
    if (ownedResult.error) return serviceUnavailable('Your approved business locations could not be loaded.', ownedResult.error);
    const applicationIds = (ownedResult.applications || []).map(application => application.id);
    if (!applicationIds.length) return NextResponse.json({ error: 'No approved merchant location is linked to this owner account.' }, { status: 403 });

    const { data: enrollments, error: enrollmentsError } = await database
      .from('merchant_pilot_enrollments')
      .select('id,application_id')
      .in('application_id', applicationIds);
    if (enrollmentsError) return serviceUnavailable('Your subscription details could not be loaded.', enrollmentsError);
    const enrollmentIds = (enrollments || []).map(enrollment => enrollment.id);
    const { data: invoice, error: invoiceError } = enrollmentIds.length
      ? await database.from('merchant_pilot_invoices')
        .select('id,enrollment_id,amount_kes,status,invoice_number,payment_reference,payment_method')
        .eq('id', invoiceId)
        .in('enrollment_id', enrollmentIds)
        .maybeSingle()
      : { data: null, error: null };
    if (invoiceError) return serviceUnavailable('The invoice could not be loaded.', invoiceError);
    if (!invoice) return NextResponse.json({ error: 'That invoice is not linked to your verified merchant account.' }, { status: 404 });
    if (invoice.status !== 'pending') {
      return NextResponse.json({ error: 'Only pending invoices can be paid online.' }, { status: 409 });
    }
    if (invoice.payment_reference || invoice.payment_method) {
      return NextResponse.json({ error: 'A payment report already exists for this invoice. Contact OnlineBar before using another payment method.' }, { status: 409 });
    }

    const callbackSecret = randomBytes(32).toString('hex');
    const externalReference = `OBP-${randomUUID()}`;
    const amountKes = Number(invoice.amount_kes);
    if (!Number.isSafeInteger(amountKes) || amountKes < 1) {
      return NextResponse.json({ error: 'This invoice has an invalid payment amount. Contact OnlineBar.' }, { status: 409 });
    }
    const { error: attemptError } = await database.from('merchant_subscription_payment_attempts')
      .insert({
        invoice_id: invoice.id,
        external_reference: externalReference,
        callback_secret_hash: createHash('sha256').update(callbackSecret).digest('hex'),
        amount_kes: amountKes,
        payer_phone: phone,
        status: 'initializing'
      });
    if (attemptError) {
      if (attemptError.code === '23505') {
        return NextResponse.json({ error: 'A payment prompt is already pending for this invoice. Check the phone before trying again.' }, { status: 409 });
      }
      if (attemptError.code === 'P0001') {
        return NextResponse.json({ error: attemptError.message }, { status: 409 });
      }
      return serviceUnavailable('A secure payment attempt could not be created.', attemptError);
    }

    const callbackUrl = new URL('/api/payhero/merchant-subscriptions/webhook', getPublicBaseUrl());
    callbackUrl.searchParams.set('key', callbackSecret);
    const invoiceEnrollment = (enrollments || []).find(item => item.id === invoice.enrollment_id);
    const merchant = (ownedResult.applications || []).find(application =>
      application.id === invoiceEnrollment?.application_id
    );
    try {
      const payment = await initializePayHeroOrderPayment({
        amountMinor: amountKes * 100,
        phone,
        customerName: merchant?.business_name || email,
        externalReference,
        callbackUrl: callbackUrl.toString()
      });
      const { error: updateError } = await database.from('merchant_subscription_payment_attempts')
        .update({
          payhero_reference: payment.reference,
          checkout_request_id: payment.checkoutRequestId,
          status: 'queued',
          updated_at: new Date().toISOString()
        })
        .eq('external_reference', externalReference)
        .eq('status', 'initializing');
      if (updateError) {
        console.error('[MerchantBilling] PayHero prompt started, but its references could not be saved:', updateError);
        return NextResponse.json({ error: 'The payment prompt may have started, but confirmation could not be saved. Do not retry; contact OnlineBar with invoice ' + invoice.invoice_number + '.' }, { status: 503 });
      }
      return NextResponse.json({
        ok: true,
        message: 'A PayHero M-Pesa prompt was sent. Complete it on your phone; access updates after payment is verified.',
        invoiceNumber: invoice.invoice_number
      }, { status: 202, headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      const { error: attemptUpdateError } = await database.from('merchant_subscription_payment_attempts')
        .update({ status: 'unknown', updated_at: new Date().toISOString() })
        .eq('external_reference', externalReference)
        .eq('status', 'initializing');
      if (attemptUpdateError) console.error('[MerchantBilling] Could not record an uncertain PayHero attempt:', attemptUpdateError);
      console.error('[MerchantBilling] PayHero subscription prompt result is uncertain:', error);
      return NextResponse.json({ error: 'PayHero could not confirm whether the prompt started. Check your phone before retrying or contact OnlineBar.' }, { status: 503 });
    }
  }

  if (body.action === 'report_bank_transfer') {
    const invoiceId = typeof body.invoiceId === 'string' ? body.invoiceId : '';
    const paymentReference = typeof body.paymentReference === 'string' ? body.paymentReference.trim() : '';
    if (!uuidPattern.test(invoiceId) || paymentReference.length < 3 || paymentReference.length > 100
      || /[\u0000-\u001f\u007f]/.test(paymentReference)) {
      return NextResponse.json({ error: 'Enter the invoice and bank transfer reference exactly as shown by your bank.' }, { status: 400 });
    }

    const database: SupabaseClient = createClient(configuration.url, configuration.serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false }
    });
    const ownedResult = await getOwnedApprovedApplications(database, user.id, email);
    if (ownedResult.error) return serviceUnavailable('Your approved business locations could not be loaded.', ownedResult.error);
    const applicationIds = (ownedResult.applications || []).map(application => application.id);
    if (!applicationIds.length) return NextResponse.json({ error: 'No approved merchant location is linked to this owner account.' }, { status: 403 });

    const { data: enrollments, error: enrollmentsError } = await database
      .from('merchant_pilot_enrollments')
      .select('id')
      .in('application_id', applicationIds);
    if (enrollmentsError) return serviceUnavailable('Your subscription details could not be loaded.', enrollmentsError);
    const enrollmentIds = (enrollments || []).map(enrollment => enrollment.id);
    const { data: invoice, error: invoiceError } = enrollmentIds.length
      ? await database.from('merchant_pilot_invoices')
        .select('id,status,payment_reference,payment_method')
        .eq('id', invoiceId)
        .in('enrollment_id', enrollmentIds)
        .maybeSingle()
      : { data: null, error: null };
    if (invoiceError) return serviceUnavailable('The invoice could not be loaded.', invoiceError);
    if (!invoice) return NextResponse.json({ error: 'That invoice is not linked to your verified merchant account.' }, { status: 404 });
    if (invoice.status !== 'pending') {
      return NextResponse.json({ error: 'Only pending invoices can receive a bank transfer report.' }, { status: 409 });
    }
    if (invoice.payment_reference || invoice.payment_method) {
      return NextResponse.json({ error: 'A payment report already exists for this invoice. Contact OnlineBar before retrying.' }, { status: 409 });
    }

    const { data: reportedInvoice, error: reportError } = await database.rpc('report_merchant_subscription_bank_transfer', {
      p_invoice_id: invoice.id,
      p_actor_user_id: user.id,
      p_payment_reference: paymentReference
    });
    if (reportError) {
      console.error('[MerchantBilling] Could not record merchant bank transfer report:', reportError);
      if (reportError.code === 'P0001' || reportError.code === 'P0002') {
        return NextResponse.json({ error: reportError.message }, { status: 409 });
      }
      if (reportError.code === 'PGRST202' || reportError.code === '42883') {
        return NextResponse.json({
          error: 'Merchant bank transfer reporting is not installed. Apply supabase/MERCHANT_SUBSCRIPTION_BANK_TRANSFER_MIGRATION.sql.'
        }, { status: 503 });
      }
      return serviceUnavailable('Your bank transfer report could not be saved.', reportError);
    }
    if (!reportedInvoice || reportedInvoice.id !== invoice.id) {
      console.error('[MerchantBilling] Bank transfer report RPC returned an invalid invoice:', reportedInvoice);
      return NextResponse.json({ error: 'The transfer report could not be confirmed. Refresh billing before submitting again.' }, { status: 503 });
    }

    return NextResponse.json({
      ok: true,
      message: 'Your bank transfer reference was recorded. The invoice remains pending until OnlineBar verifies the payment.'
    }, { status: 202, headers: { 'Cache-Control': 'no-store' } });
  }

  if (body.action === 'submit_weekly_review') {
    const textFields = ['workedWell', 'needsFixing', 'wouldAdd', 'wouldRemove'] as const;
    const hasInvalidText = textFields.some(field => {
      const value = body[field];
      return typeof value !== 'string' || value.trim().length < 3 || value.trim().length > 2000;
    });
    if (
      typeof body.enrollmentId !== 'string'
      || !uuidPattern.test(body.enrollmentId)
      || typeof body.weekNumber !== 'number'
      || !Number.isSafeInteger(body.weekNumber)
      || typeof body.overallRating !== 'number'
      || !Number.isSafeInteger(body.overallRating)
      || body.overallRating < 1
      || body.overallRating > 5
      || hasInvalidText
    ) {
      return NextResponse.json({ error: 'Rate your experience and complete each weekly feedback prompt.' }, { status: 400 });
    }

    const database = createClient(configuration.url, configuration.serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false }
    });
    const ownedResult = await getOwnedApprovedApplications(database, user.id, email);
    if (ownedResult.error) return serviceUnavailable('Your approved business locations could not be loaded.', ownedResult.error);
    const applicationIds = (ownedResult.applications || []).map(application => application.id);
    if (!applicationIds.length) return NextResponse.json({ error: 'No approved merchant location is linked to this owner account.' }, { status: 403 });

    const { data: enrollment, error: enrollmentError } = await database.from('merchant_pilot_enrollments')
      .select('id,status,activated_at,trial_days')
      .eq('id', body.enrollmentId)
      .in('application_id', applicationIds)
      .maybeSingle();
    if (enrollmentError) return serviceUnavailable('Your pilot details could not be loaded.', enrollmentError);
    if (!enrollment) return NextResponse.json({ error: 'Pilot not found for this owner account.' }, { status: 404 });
    if (enrollment.status !== 'active' || !enrollment.activated_at) {
      return NextResponse.json({ error: 'Weekly reviews are available only while your pilot is active.' }, { status: 409 });
    }
    const dueWeekCount = Math.min(
      Math.floor(enrollment.trial_days / 7),
      Math.floor((Date.now() - new Date(enrollment.activated_at).getTime()) / (7 * 24 * 60 * 60 * 1000))
    );
    if (body.weekNumber < 1 || body.weekNumber > dueWeekCount) {
      return NextResponse.json({ error: 'This weekly review is not due yet.' }, { status: 409 });
    }

    const { data: review, error: reviewError } = await database.rpc('submit_merchant_pilot_weekly_review', {
      p_enrollment_id: enrollment.id,
      p_review_week: body.weekNumber,
      p_overall_rating: body.overallRating,
      p_worked_well: body.workedWell,
      p_needs_fixing: body.needsFixing,
      p_would_add: body.wouldAdd,
      p_would_remove: body.wouldRemove,
      p_actor: email
    });
    if (reviewError) {
      console.error('[MerchantBilling] Weekly merchant feedback could not be saved:', reviewError);
      if (['PGRST202', '42883'].includes(reviewError.code || '')) {
        return NextResponse.json({ error: 'Weekly reviews are not installed yet. OnlineBar must apply the pilot billing migration.' }, { status: 503 });
      }
      if (reviewError.code === '23505') {
        return NextResponse.json({ error: 'You have already submitted feedback for this pilot week.' }, { status: 409 });
      }
      return NextResponse.json({
        error: /not due yet/i.test(reviewError.message)
          ? 'This weekly review is not due yet.'
          : /active pilot/i.test(reviewError.message)
            ? 'Weekly reviews are available only while your pilot is active.'
            : 'Your weekly feedback could not be saved. Please try again or contact OnlineBar.'
      }, { status: /not due yet|active pilot/i.test(reviewError.message) ? 409 : 503 });
    }
    return NextResponse.json({ ok: true, review }, { headers: { 'Cache-Control': 'no-store' } });
  }

  if (
    !['accept_offer', 'decline_offer'].includes(String(body.action))
    || typeof body.enrollmentId !== 'string'
    || !uuidPattern.test(body.enrollmentId)
    || (body.note !== undefined && (typeof body.note !== 'string' || body.note.trim().length > 1000))
  ) {
    return NextResponse.json({ error: 'Choose a valid offer response.' }, { status: 400 });
  }

  const database = createClient(configuration.url, configuration.serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  const ownedResult = await getOwnedApprovedApplications(database, user.id, email);
  if (ownedResult.error) return serviceUnavailable('Your approved business locations could not be loaded.', ownedResult.error);
  const applicationIds = (ownedResult.applications || []).map(application => application.id);
  if (!applicationIds.length) return NextResponse.json({ error: 'No approved merchant location is linked to this owner account.' }, { status: 403 });

  const { data: enrollment, error: enrollmentError } = await database.from('merchant_pilot_enrollments')
    .select('id')
    .eq('id', body.enrollmentId)
    .in('application_id', applicationIds)
    .maybeSingle();
  if (enrollmentError) return serviceUnavailable('Your pilot offer could not be loaded.', enrollmentError);
  if (!enrollment) return NextResponse.json({ error: 'Pilot offer not found for this owner account.' }, { status: 404 });

  const action = body.action === 'accept_offer' ? 'merchant_accept' : 'merchant_decline';
  const { error: actionError } = await database.rpc('manage_merchant_pilot_enrollment', {
    p_enrollment_id: enrollment.id,
    p_action: action,
    p_note: typeof body.note === 'string' ? body.note.trim() : null,
    p_actor: email,
    p_merchant_accepted: action === 'merchant_accept'
  });
  if (actionError) {
    console.error('[MerchantBilling] Merchant pilot response could not be recorded:', actionError);
    if (['PGRST202', '42883'].includes(actionError.code || '')) {
      return NextResponse.json({ error: 'Merchant pilot billing is not installed yet. OnlineBar must apply the pilot billing migration.' }, { status: 503 });
    }
    return NextResponse.json({
      error: /transition is not permitted/i.test(actionError.message)
        ? 'This offer is no longer waiting for a response. Refresh your billing page.'
        : 'Your offer response could not be saved. Please try again or contact OnlineBar.'
    }, { status: /transition is not permitted/i.test(actionError.message) ? 409 : 503 });
  }
  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
}
