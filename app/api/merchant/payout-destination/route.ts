import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { normalizeMerchantPayoutDestination } from '@/lib/merchantPayoutDestination.mjs';
import { decryptMerchantPayoutDetails, encryptMerchantPayoutDetails } from '@/lib/merchantPayoutDestination.server';
import { normalizeTicketPhoneNumber } from '@/lib/ticketing/phone';
import { isSameOriginRequest } from '@/lib/adminAccess.server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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

async function getAccount(request: Request) {
  const clients = getClients();
  if (!clients) {
    return { response: NextResponse.json({ error: 'Merchant payout destination storage is not configured.' }, { status: 503 }) };
  }
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return { response: NextResponse.json({ error: 'Sign in to manage your payout destination.' }, { status: 401 }) };
  const { data, error } = await clients.auth.auth.getUser(token);
  const user = data.user;
  const email = user?.email && (user.email_confirmed_at || user.confirmed_at)
    ? user.email.trim().toLowerCase()
    : '';
  if (error || !user || !email) {
    return { response: NextResponse.json({ error: 'A verified merchant owner account is required.' }, { status: 401 }) };
  }
  return { database: clients.database, user: { id: user.id, email } };
}

async function getOwnedApplication(
  database: SupabaseClient,
  applicationId: string,
  user: { id: string; email: string }
) {
  const { data: linkedApplication, error: linkedError } = await database
    .from('merchant_applications')
    .select('id')
    .eq('id', applicationId)
    .eq('account_user_id', user.id)
    .eq('status', 'approved')
    .maybeSingle();
  if (linkedError) throw linkedError;
  if (linkedApplication) return linkedApplication;

  const { data, error } = await database
    .from('merchant_applications')
    .select('id')
    .eq('id', applicationId)
    .eq('email', user.email)
    .eq('status', 'approved')
    .maybeSingle();
  if (error) throw error;
  return data;
}

function isMissingPayoutSchema(error: { code?: string; message?: string }) {
  return ['42P01', 'PGRST202', 'PGRST205'].includes(error.code || '')
    || /merchant_payout_destination|account_user_id|schema cache|does not exist/i.test(error.message || '');
}

function unavailable(error: unknown) {
  const databaseError = error as { code?: string; message?: string };
  console.error('[MerchantPayoutDestination] Request failed:', error);
  if (isMissingPayoutSchema(databaseError)) {
    return NextResponse.json({
      error: /account_user_id/i.test(databaseError.message || '')
        ? 'Merchant account linking is not installed. Apply supabase/MERCHANT_APPLICATION_ACCOUNT_LINK_MIGRATION.sql, then retry.'
        : 'Payout destination storage is not installed. Apply supabase/MERCHANT_PAYOUT_DESTINATIONS_MIGRATION.sql.'
    }, { status: 503 });
  }
  if (/PAYMENT_CREDENTIAL_ENCRYPTION_KEY/.test(databaseError?.message || '')) {
    return NextResponse.json({
      error: 'Secure payout storage is not configured. Ask OnlineBar to set PAYMENT_CREDENTIAL_ENCRYPTION_KEY and redeploy.'
    }, { status: 503 });
  }
  return NextResponse.json({ error: 'Payout destination could not be saved or loaded. Please try again.' }, { status: 503 });
}

export async function GET(request: Request) {
  const account = await getAccount(request);
  if ('response' in account) return account.response;
  const applicationId = new URL(request.url).searchParams.get('applicationId') || '';
  if (!uuidPattern.test(applicationId)) {
    return NextResponse.json({ error: 'Choose a valid approved business location.' }, { status: 400 });
  }

  try {
    const application = await getOwnedApplication(account.database, applicationId, account.user);
    if (!application) return NextResponse.json({ error: 'That approved business is not linked to your owner account.' }, { status: 404 });
    const { data, error } = await account.database.from('merchant_payout_destinations')
      .select('id,method,encrypted_details,account_last_four,status,submitted_at,reviewed_at,reviewed_by,review_note')
      .eq('application_id', application.id)
      .maybeSingle();
    if (error) throw error;
    if (!data) return NextResponse.json({ destination: null }, {
      headers: { 'Cache-Control': 'private, no-store, max-age=0' }
    });

    const details = normalizeMerchantPayoutDestination(decryptMerchantPayoutDetails(data.encrypted_details));
    if (!details.ok || details.details.method !== data.method) {
      throw new Error('Stored payout destination could not be validated.');
    }
    const { error: auditError } = await account.database.from('merchant_payout_destination_events').insert({
      destination_id: data.id,
      application_id: application.id,
      event_type: 'viewed',
      actor: account.user.email,
      details: { method: data.method, account_last_four: data.account_last_four, status: data.status }
    });
    if (auditError) throw auditError;
    return NextResponse.json({
      destination: {
        id: data.id,
        ...details.details,
        accountLastFour: data.account_last_four,
        status: data.status,
        submittedAt: data.submitted_at,
        reviewedAt: data.reviewed_at,
        reviewNote: data.review_note
      }
    }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
  } catch (error) {
    return unavailable(error);
  }
}

export async function PUT(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  }
  const account = await getAccount(request);
  if ('response' in account) return account.response;

  let body: Record<string, unknown>;
  try {
    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > 8192) {
      return NextResponse.json({ error: 'Payout destination request is too large.' }, { status: 413 });
    }
    const value: unknown = JSON.parse(rawBody);
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return NextResponse.json({ error: 'Enter valid payout destination details.' }, { status: 400 });
    }
    body = value as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Enter valid payout destination details.' }, { status: 400 });
  }
  const applicationId = typeof body.applicationId === 'string' ? body.applicationId : '';
  if (!uuidPattern.test(applicationId)) {
    return NextResponse.json({ error: 'Choose a valid approved business location.' }, { status: 400 });
  }

  const phone = body.method === 'mpesa' && typeof body.mpesaPhone === 'string'
    ? normalizeTicketPhoneNumber(body.mpesaPhone)
    : '';
  const validation = normalizeMerchantPayoutDestination({
    ...body,
    mpesaPhone: phone || ''
  });
  if (!validation.ok) {
    return NextResponse.json({ error: validation.error }, { status: 400 });
  }
  const details = validation.details;
  const sensitiveValue = details.method === 'mpesa' ? details.mpesaPhone : details.accountNumber;
  const accountLastFour = sensitiveValue.slice(-4);

  try {
    const application = await getOwnedApplication(account.database, applicationId, account.user);
    if (!application) return NextResponse.json({ error: 'That approved business is not linked to your owner account.' }, { status: 404 });
    const encryptedDetails = encryptMerchantPayoutDetails(details);
    const { data, error } = await account.database.rpc('save_merchant_payout_destination', {
      p_user_id: account.user.id,
      p_email: account.user.email,
      p_application_id: application.id,
      p_method: details.method,
      p_encrypted_details: encryptedDetails,
      p_account_last_four: accountLastFour
    });
    if (error) throw error;
    const saved = data as {
      id: string;
      status: string;
      submitted_at: string;
      review_note: string | null;
    };
    return NextResponse.json({
      destination: {
        id: saved.id,
        ...details,
        accountLastFour,
        status: saved.status,
        submittedAt: saved.submitted_at,
        reviewedAt: null,
        reviewNote: saved.review_note
      },
      message: 'Payout details saved and sent for independent finance verification. Editing them will require verification again.'
    }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
  } catch (error) {
    return unavailable(error);
  }
}
