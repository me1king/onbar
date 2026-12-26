import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { decryptMerchantPayoutDetails } from '@/lib/merchantPayoutDestination.server';
import { normalizeMerchantPayoutDestination } from '@/lib/merchantPayoutDestination.mjs';
import { getAdminSession, hasAdminPermission, isSameOriginRequest } from '@/lib/adminAccess.server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function getAdminAccess() {
  const session = await getAdminSession();
  if (!session) return { response: NextResponse.json({ error: 'Admin access required.' }, { status: 401 }) };
  if (!hasAdminPermission(session, 'can_execute_payouts')) {
    return { response: NextResponse.json({ error: 'Payout permission required to view or verify destination details.' }, { status: 403 }) };
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceKey) {
    return { response: NextResponse.json({ error: 'Payout destination database access is not configured.' }, { status: 503 }) };
  }
  return {
    database: createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } }),
    actor: session.email?.trim().toLowerCase() || session.role.toLowerCase()
  };
}

function unavailable(error: unknown) {
  const databaseError = error as { code?: string; message?: string };
  console.error('[MerchantPayoutDestinationAdmin] Request failed:', error);
  if (databaseError?.code === '42P01') {
    return NextResponse.json({
      error: 'The connected database is missing a payout destination table (42P01). Run the full payout migration on the Supabase project used by this app.'
    }, { status: 503 });
  }
  if (databaseError?.code === 'PGRST205') {
    return NextResponse.json({
      error: 'The Supabase API schema cache cannot find a payout destination table (PGRST205). Confirm the migration succeeded in this project, then reload the API schema.'
    }, { status: 503 });
  }
  if (databaseError?.code === 'PGRST202') {
    return NextResponse.json({
      error: 'A payout destination database function is missing from the Supabase API schema cache (PGRST202). Verify the migration and reload the API schema.'
    }, { status: 503 });
  }
  if (databaseError?.code === 'PGRST204') {
    return NextResponse.json({
      error: 'The payout destination schema is missing a required column (PGRST204). Run the full, current payout migration on this project.'
    }, { status: 503 });
  }
  if (/merchant_payout_destination|schema cache|does not exist/i.test(databaseError?.message || '')) {
    return NextResponse.json({
      error: `Payout schema lookup failed${databaseError?.code ? ` (${databaseError.code})` : ''}. Check the Supabase server log for [MerchantPayoutDestinationAdmin] and verify the migration on the connected project.`
    }, { status: 503 });
  }
  if (/PAYMENT_CREDENTIAL_ENCRYPTION_KEY/.test(databaseError?.message || '')) {
    return NextResponse.json({
      error: 'Secure payout storage is not configured. Set PAYMENT_CREDENTIAL_ENCRYPTION_KEY on the server and redeploy.'
    }, { status: 503 });
  }
  return NextResponse.json({ error: 'Payout destination could not be loaded or reviewed.' }, { status: 503 });
}

export async function GET(request: Request) {
  const access = await getAdminAccess();
  if ('response' in access) return access.response;
  const query = new URL(request.url).searchParams;
  if (query.get('status') === 'pending_review') {
    try {
      const { data: destinations, error } = await access.database.from('merchant_payout_destinations')
        .select('id,application_id,method,account_last_four,status,submitted_at')
        .eq('status', 'pending_review')
        .order('submitted_at', { ascending: true })
        .limit(500);
      if (error) throw error;
      const rows = destinations || [];
      if (!rows.length) return NextResponse.json({ destinations: [] }, {
        headers: { 'Cache-Control': 'private, no-store, max-age=0' }
      });

      const applicationIds = [...new Set(rows.map(destination => destination.application_id))];
      const { data: applications, error: applicationsError } = await access.database.from('merchant_applications')
        .select('id,business_name,trading_name')
        .in('id', applicationIds);
      if (applicationsError) throw applicationsError;
      const applicationById = new Map((applications || []).map(application => [application.id, application]));
      return NextResponse.json({
        destinations: rows.map(destination => {
          const application = applicationById.get(destination.application_id);
          return {
            id: destination.id,
            applicationId: destination.application_id,
            businessName: application?.trading_name || application?.business_name || 'Merchant business',
            method: destination.method,
            accountLastFour: destination.account_last_four,
            status: destination.status,
            submittedAt: destination.submitted_at
          };
        })
      }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
    } catch (error) {
      return unavailable(error);
    }
  }

  const applicationId = query.get('applicationId') || '';
  if (!uuidPattern.test(applicationId)) {
    return NextResponse.json({ error: 'Choose a valid merchant business.' }, { status: 400 });
  }

  try {
    const { data: application, error: applicationError } = await access.database.from('merchant_applications')
      .select('id,status')
      .eq('id', applicationId)
      .maybeSingle();
    if (applicationError) throw applicationError;
    if (!application) return NextResponse.json({ error: 'Merchant business was not found.' }, { status: 404 });
    if (application.status !== 'approved') {
      return NextResponse.json({ destination: null, unavailableReason: 'Payout destinations are available for approved merchants.' }, {
        headers: { 'Cache-Control': 'private, no-store, max-age=0' }
      });
    }

    const { data, error } = await access.database.from('merchant_payout_destinations')
      .select('id,application_id,method,encrypted_details,account_last_four,status,submitted_at,reviewed_at,reviewed_by,review_note')
      .eq('application_id', applicationId)
      .maybeSingle();
    if (error) throw error;
    if (!data) return NextResponse.json({ destination: null }, {
      headers: { 'Cache-Control': 'private, no-store, max-age=0' }
    });

    const details = normalizeMerchantPayoutDestination(decryptMerchantPayoutDetails(data.encrypted_details));
    if (!details.ok || details.details.method !== data.method) {
      throw new Error('Stored payout destination could not be validated.');
    }
    const { error: auditError } = await access.database.from('merchant_payout_destination_events').insert({
      destination_id: data.id,
      application_id: applicationId,
      event_type: 'viewed',
      actor: access.actor,
      details: { method: data.method, account_last_four: data.account_last_four, status: data.status }
    });
    if (auditError) throw auditError;
    return NextResponse.json({
      destination: {
        id: data.id,
        applicationId: data.application_id,
        ...details.details,
        accountLastFour: data.account_last_four,
        status: data.status,
        submittedAt: data.submitted_at,
        reviewedAt: data.reviewed_at,
        reviewedBy: data.reviewed_by,
        reviewNote: data.review_note
      }
    }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
  } catch (error) {
    return unavailable(error);
  }
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  }
  const access = await getAdminAccess();
  if ('response' in access) return access.response;

  let body: {
    applicationId?: unknown;
    destinationId?: unknown;
    status?: unknown;
    note?: unknown;
    independentlyVerified?: unknown;
  };
  try {
    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > 8192) {
      return NextResponse.json({ error: 'Payout review request is too large.' }, { status: 413 });
    }
    const parsedBody: unknown = JSON.parse(rawBody);
    if (parsedBody === null || typeof parsedBody !== 'object' || Array.isArray(parsedBody)) {
      return NextResponse.json({ error: 'Choose a valid payout review decision.' }, { status: 400 });
    }
    body = parsedBody as typeof body;
  } catch {
    return NextResponse.json({ error: 'Choose a valid payout review decision.' }, { status: 400 });
  }
  if (!uuidPattern.test(String(body.applicationId || ''))
    || !uuidPattern.test(String(body.destinationId || ''))
    || !['verified', 'rejected'].includes(String(body.status))
    || (body.note !== undefined && typeof body.note !== 'string')) {
    return NextResponse.json({ error: 'Choose a valid payout review decision.' }, { status: 400 });
  }
  const status = body.status as 'verified' | 'rejected';
  const note = typeof body.note === 'string' ? body.note.trim() : '';
  if (status === 'verified' && body.independentlyVerified !== true) {
    return NextResponse.json({ error: 'Confirm independent verification before marking the destination verified.' }, { status: 400 });
  }
  if (status === 'rejected' && note.length < 5) {
    return NextResponse.json({ error: 'Add a reason of at least five characters before requesting corrected details.' }, { status: 400 });
  }
  if (note.length > 1000) {
    return NextResponse.json({ error: 'The review note must be 1,000 characters or fewer.' }, { status: 400 });
  }

  const { data: destination, error: destinationError } = await access.database.from('merchant_payout_destinations')
    .select('id,application_id,status')
    .eq('id', body.destinationId)
    .eq('application_id', body.applicationId)
    .maybeSingle();
  if (destinationError) return unavailable(destinationError);
  if (!destination || destination.status !== 'pending_review') {
    return NextResponse.json({ error: 'Only a pending payout destination can be reviewed. Refresh and check its current status.' }, { status: 409 });
  }

  const { data, error } = await access.database.rpc('review_merchant_payout_destination', {
    p_destination_id: destination.id,
    p_application_id: destination.application_id,
    p_status: status,
    p_actor: access.actor,
    p_review_note: note || null,
    p_independently_verified: body.independentlyVerified === true
  });
  if (error) return unavailable(error);
  return NextResponse.json({ destination: data }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}
