import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { isSameOriginRequest } from '@/lib/adminAccess.server';
import { getMerchantPlanAccess } from '@/lib/merchantPlanAccess.server';

export const dynamic = 'force-dynamic';

const categories = ['stock', 'rent', 'payroll', 'utilities', 'delivery', 'maintenance', 'marketing', 'gateway_fee', 'tax', 'refund', 'other'] as const;

function configuration() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const publicKey = (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )?.trim();
  return url && serviceKey && publicKey ? { url, serviceKey, publicKey } : null;
}

async function getAccount(request: Request) {
  const config = configuration();
  if (!config) {
    return { response: NextResponse.json({ error: 'Merchant expense tracking is not configured.' }, { status: 503 }) };
  }
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return { response: NextResponse.json({ error: 'Sign in to manage business expenses.' }, { status: 401 }) };

  const auth = createClient(config.url, config.publicKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  const { data, error } = await auth.auth.getUser(token);
  if (error || !data.user?.email || !(data.user.email_confirmed_at || data.user.confirmed_at)) {
    return { response: NextResponse.json({ error: 'A verified merchant account is required.' }, { status: 401 }) };
  }
  const database = createClient(config.url, config.serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  return { database, user: data.user, email: data.user.email.trim().toLowerCase() };
}

function unavailable(error: { code?: string; message?: string }) {
  console.error('[MerchantExpenses] Expense request failed:', error);
  return NextResponse.json({
    error: /merchant_expense_entries|schema cache|does not exist/i.test(error.message || '')
      ? 'Expense tracking is not installed. Apply supabase/MERCHANT_EXPENSE_LEDGER_MIGRATION.sql.'
      : 'Merchant expense data could not be loaded.'
  }, { status: 503 });
}

export async function GET(request: Request) {
  const account = await getAccount(request);
  if ('response' in account) return account.response;

  const { data: locations, error: locationError } = await account.database
    .from('merchant_applications')
    .select('id,business_name,trading_name')
    .eq('email', account.email)
    .eq('status', 'approved')
    .order('business_name');
  if (locationError) return unavailable(locationError);
  const planResults = await Promise.all((locations || []).map(async location => {
    try {
      return { location, access: await getMerchantPlanAccess(account.database, location.id), error: null };
    } catch (error) {
      return { location, access: null, error };
    }
  }));
  const planFailure = planResults.find(result => result.error);
  if (planFailure?.error) {
    return unavailable(planFailure.error instanceof Error
      ? { message: planFailure.error.message }
      : { message: 'Plan access could not be verified.' });
  }
  const entitledLocations = planResults
    .filter(result => result.access?.features.expenseLedger)
    .map(result => result.location);
  const ids = entitledLocations.map(location => location.id);
  if (!ids.length && locations?.length) {
    return NextResponse.json({ error: 'Expense tracking requires an active Growth or Multi-location subscription. Review plans at /merchant/billing.' }, { status: 403 });
  }
  if (!ids.length) return NextResponse.json({ locations: [], expenses: [] }, {
    headers: { 'Cache-Control': 'private, no-store, max-age=0' }
  });

  const { data: expenses, error } = await account.database
    .from('merchant_expense_entries')
    .select('id,application_id,incurred_on,category,description,amount_ksh,receipt_reference,created_at')
    .in('application_id', ids)
    .order('incurred_on', { ascending: false })
    .limit(1000);
  if (error) return unavailable(error);
  return NextResponse.json({ locations: entitledLocations, expenses: expenses || [] }, {
    headers: { 'Cache-Control': 'private, no-store, max-age=0' }
  });
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  }
  const account = await getAccount(request);
  if ('response' in account) return account.response;

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Send a valid expense record.' }, { status: 400 });
  }

  const applicationId = typeof body.applicationId === 'string' ? body.applicationId : '';
  const incurredOn = typeof body.incurredOn === 'string' ? body.incurredOn : '';
  const category = typeof body.category === 'string' ? body.category : '';
  const description = typeof body.description === 'string' ? body.description.trim() : '';
  const amount = Number(body.amountKsh);
  const receiptReference = typeof body.receiptReference === 'string'
    ? body.receiptReference.trim()
    : '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(applicationId)
    || !/^\d{4}-\d{2}-\d{2}$/.test(incurredOn)
    || !categories.includes(category as typeof categories[number])
    || !description || description.length > 240
    || !Number.isFinite(amount) || amount <= 0 || amount > 100000000
    || receiptReference.length > 120) {
    return NextResponse.json({ error: 'Check the location, date, category, description, amount and receipt reference.' }, { status: 400 });
  }
  const parsedDate = new Date(`${incurredOn}T00:00:00.000Z`);
  if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== incurredOn) {
    return NextResponse.json({ error: 'Enter a real expense date.' }, { status: 400 });
  }

  const { data: location, error: locationError } = await account.database
    .from('merchant_applications')
    .select('id')
    .eq('id', applicationId)
    .eq('email', account.email)
    .eq('status', 'approved')
    .maybeSingle();
  if (locationError) return unavailable(locationError);
  if (!location) return NextResponse.json({ error: 'That approved business location is not linked to your account.' }, { status: 403 });
  let planAccess;
  try {
    planAccess = await getMerchantPlanAccess(account.database, applicationId);
  } catch (error) {
    return unavailable(error instanceof Error ? { message: error.message } : { message: 'Plan access could not be verified.' });
  }
  if (!planAccess.features.expenseLedger) {
    return NextResponse.json({ error: 'Expense tracking requires an active Growth or Multi-location subscription. Review plans at /merchant/billing.' }, { status: 403 });
  }

  const { data, error } = await account.database.from('merchant_expense_entries')
    .insert({
      application_id: applicationId,
      created_by: account.user.id,
      incurred_on: incurredOn,
      category,
      description,
      amount_ksh: Math.round(amount * 100) / 100,
      receipt_reference: receiptReference || null
    })
    .select('id,application_id,incurred_on,category,description,amount_ksh,receipt_reference,created_at')
    .single();
  if (error) return unavailable(error);
  return NextResponse.json({ expense: data }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
}
