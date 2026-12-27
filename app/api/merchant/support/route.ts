import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { findMerchantStaffMembership } from '@/lib/merchantStaff.server';
import { getMerchantPlanAccess } from '@/lib/merchantPlanAccess.server';
import { normalizeMerchantBillingCopy } from '@/lib/merchantBilling';
import { isMissingMerchantBillingSchema } from '@/lib/merchantSupport.mjs';

export const dynamic = 'force-dynamic';

const supportCategories = new Set([
  'Orders and payouts',
  'Catalog and stock',
  'Delivery',
  'Account and onboarding',
  'Other'
]);

function getClients() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const publicKey = (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )?.trim();
  if (!url || !serviceKey || !publicKey) return null;

  const options = { auth: { autoRefreshToken: false, persistSession: false } };
  return {
    auth: createClient(url, publicKey, options),
    database: createClient(url, serviceKey, options)
  };
}

async function getAccess(request: Request) {
  const clients = getClients();
  if (!clients) return { error: 'Merchant support is not configured on the server.', status: 503 as const };

  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return { error: 'Sign in to open merchant support.', status: 401 as const };
  const { data, error } = await clients.auth.auth.getUser(token);
  const user = data.user;
  const email = user?.email?.trim().toLowerCase() || null;
  if (error || !user || !(user.email_confirmed_at || user.confirmed_at || user.phone_confirmed_at)) {
    return { error: 'A verified merchant account is required.', status: 401 as const };
  }

  const applicationId = new URL(request.url).searchParams.get('applicationId') || '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(applicationId)) {
    return { error: 'Choose a valid merchant business.', status: 400 as const };
  }
  const { data: application, error: applicationError } = await clients.database
    .from('merchant_applications')
    .select('id, status, email, account_user_id, business_name, trading_name')
    .eq('id', applicationId)
    .maybeSingle();
  if (applicationError) {
    console.error('[MerchantSupport] Could not verify business access:', applicationError);
    return { error: 'Your merchant access could not be verified.', status: 503 as const };
  }
  if (!application || application.status !== 'approved') {
    return { error: 'An approved business linked to your account is required.', status: 404 as const };
  }

  let authorized = application.account_user_id === user.id
    || Boolean(email && String(application.email || '').trim().toLowerCase() === email);
  if (!authorized) {
    try {
      authorized = Boolean(await findMerchantStaffMembership(clients.database, applicationId, user.id, email));
    } catch (membershipError) {
      console.error('[MerchantSupport] Could not verify staff access:', membershipError);
      return { error: 'Staff access could not be verified. Confirm the staff-roles migration is installed.' , status: 503 as const };
    }
  }
  if (!authorized) return { error: 'This business is not linked to your verified account.', status: 404 as const };

  return { clients, user, email, application };
}

export async function GET(request: Request) {
  const access = await getAccess(request);
  if ('error' in access) return NextResponse.json({ error: access.error }, { status: access.status });
  const { clients, user, application } = access;

  const [
    { data: tickets, error: ticketsError },
    { error: catalogError },
    { error: orderError },
    { data: billingCopySetting, error: billingCopyError }
  ] = await Promise.all([
    clients.database.from('support_tickets')
      .select('id, subject, description, category, priority, status, admin_response, created_at, updated_at')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(50),
    clients.database.from('products').select('id').limit(1),
    clients.database.from('orders').select('id').limit(1),
    clients.database.from('settings').select('value').eq('key', 'merchant_billing_config').maybeSingle()
  ]);
  if (ticketsError) {
    console.error('[MerchantSupport] Could not load merchant support tickets:', ticketsError);
    return NextResponse.json({
      error: /support_tickets|schema cache|does not exist/i.test(ticketsError.message)
        ? 'Support tickets are not installed. Apply supabase/FINAL_ESTABLISHMENT_SQL.sql or supabase/OPERATIONAL_FEATURES_MIGRATION.sql.'
        : 'Your support requests could not be loaded.'
    }, { status: 503 });
  }
  if (billingCopyError) {
    console.error('[MerchantSupport] Could not load merchant support copy:', billingCopyError);
    return NextResponse.json({ error: 'Merchant support details could not be loaded.' }, { status: 503 });
  }

  const checks = [
    { service: 'Customer catalog', status: catalogError ? 'degraded' : 'operational' },
    { service: 'Order records', status: orderError ? 'degraded' : 'operational' }
  ];
  return NextResponse.json({
    businessName: application.trading_name || application.business_name,
    serviceStatus: checks.every(check => check.status === 'operational') ? 'operational' : 'degraded',
    checks,
    tickets: tickets || [],
    supportMessage: normalizeMerchantBillingCopy(billingCopySetting?.value).supportMessage,
    checkedAt: new Date().toISOString(),
    limitation: 'These checks cover basic catalog and order database access only. They do not verify payment, messaging, or delivery-provider uptime.'
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}

export async function POST(request: Request) {
  const access = await getAccess(request);
  if ('error' in access) return NextResponse.json({ error: access.error }, { status: access.status });
  const { clients, user, email, application } = access;

  let body: Record<string, unknown>;
  try {
    body = await request.json() as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'A valid support request is required.' }, { status: 400 });
  }
  const subject = typeof body.subject === 'string' ? body.subject.trim() : '';
  const description = typeof body.description === 'string' ? body.description.trim() : '';
  const category = typeof body.category === 'string' ? body.category : '';
  if (subject.length < 3 || subject.length > 120 || description.length < 10 || description.length > 2000
    || !supportCategories.has(category)) {
    return NextResponse.json({ error: 'Enter a subject, choose a topic, and describe the issue in 10-2,000 characters.' }, { status: 400 });
  }

  const name = application.trading_name || application.business_name || user.user_metadata?.full_name || 'Merchant';
  let priority = 'Medium';
  let priorityNotice: string | null = null;
  try {
    const planAccess = await getMerchantPlanAccess(clients.database, application.id);
    if (planAccess.accessSource === 'paid') priority = 'High';
  } catch (planError) {
    if (isMissingMerchantBillingSchema(planError)) {
      console.warn('[MerchantSupport] Billing migrations are missing; submitting the request at standard priority.');
      priorityNotice = 'Merchant billing is not installed yet, so this request was submitted at standard priority.';
    } else {
      console.error('[MerchantSupport] Could not verify paid-plan support priority:', planError);
      return NextResponse.json({ error: 'Your subscription status could not be verified. The support request was not submitted.' }, { status: 503 });
    }
  }
  const { error } = await clients.database.from('support_tickets')
    .insert({
      user_id: user.id,
      customer_name: name,
      customer_email: email,
      subject: `[Merchant: ${application.trading_name || application.business_name}] ${subject}`,
      description,
      category: `Merchant · ${category}`,
      priority,
      status: 'Open'
    });
  if (error) {
    console.error('[MerchantSupport] Could not create merchant support ticket:', error);
    const message = error.code === '42P01' || error.code === 'PGRST205'
      ? 'Support ticket storage is not installed. OnlineBar must apply the support-ticket schema migration.'
      : error.code === '42501'
        ? 'Support ticket storage permissions are not configured. Contact OnlineBar support.'
        : 'The support request could not be saved. Please contact OnlineBar through another support channel.';
    return NextResponse.json({ error: message }, { status: 503 });
  }
  return NextResponse.json({
    submitted: true,
    priority,
    priorityNotice
  }, { status: 201, headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}
