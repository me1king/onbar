import { NextResponse } from 'next/server';
import { getAdminSession, hasAdminPermission, isSameOriginRequest } from '@/lib/adminAccess.server';
import { createServerSupabaseClient } from '@/lib/serverSupabase';

export const dynamic = 'force-dynamic';

function accessDenied() {
  return NextResponse.json({ error: 'Rider management permission is required.' }, { status: 403 });
}

function migrationMissing(error: { code?: string; message?: string }) {
  return error.code === '42P01' || error.code === 'PGRST205'
    || /merchant_rider_invites|reviewed_at|review_note/i.test(error.message || '');
}

function databaseError(error: { code?: string; message?: string }, operation: string) {
  if (migrationMissing(error)) {
    return NextResponse.json({
      error: 'Rider connection review is not installed. Apply supabase/MERCHANT_RIDER_CONNECTIONS_MIGRATION.sql and supabase/MERCHANT_RIDER_ADMIN_REVIEW_MIGRATION.sql.'
    }, { status: 503 });
  }
  console.error(`[AdminRiderConnections] ${operation} failed:`, error);
  return NextResponse.json({ error: 'Rider connection requests could not be processed.' }, { status: 503 });
}

export async function GET() {
  const session = await getAdminSession();
  if (!session || !hasAdminPermission(session, 'can_manage_orders')) return accessDenied();

  const database = createServerSupabaseClient();
  if (!database) {
    return NextResponse.json({ error: 'Server-side rider database access is not configured.' }, { status: 503 });
  }

  const { data: invites, error } = await database.from('merchant_rider_invites')
    .select('id,application_id,rider_phone,created_at,accepted_at')
    .eq('status', 'awaiting_admin')
    .order('created_at', { ascending: true })
    .limit(100);
  if (error) return databaseError(error, 'Loading requests');

  const applicationIds = [...new Set((invites || []).map(invite => invite.application_id))];
  const riderPhones = [...new Set((invites || []).map(invite => invite.rider_phone))];
  const [{ data: merchants, error: merchantsError }, { data: riders, error: ridersError }] = await Promise.all([
    applicationIds.length
      ? database.from('merchant_applications')
        .select('id,business_name,status')
        .in('id', applicationIds)
      : Promise.resolve({ data: [], error: null }),
    riderPhones.length
      ? database.from('rider_status')
        .select('rider_phone,rider_name,verification_status')
        .in('rider_phone', riderPhones)
      : Promise.resolve({ data: [], error: null })
  ]);
  if (merchantsError) return databaseError(merchantsError, 'Loading merchants');
  if (ridersError) return databaseError(ridersError, 'Loading rider profiles');

  const merchantsById = new Map((merchants || []).map(merchant => [merchant.id, merchant]));
  const ridersByPhone = new Map((riders || []).map(rider => [rider.rider_phone, rider]));
  return NextResponse.json({
    requests: (invites || []).map(invite => {
      const merchant = merchantsById.get(invite.application_id);
      const rider = ridersByPhone.get(invite.rider_phone);
      return {
        id: invite.id,
        createdAt: invite.created_at,
        riderAcceptedAt: invite.accepted_at,
        riderPhone: invite.rider_phone,
        riderName: rider?.rider_name || 'Unnamed rider',
        riderVerificationStatus: rider?.verification_status || 'Unknown',
        applicationId: invite.application_id,
        merchantName: merchant?.business_name || 'Unknown merchant',
        merchantStatus: merchant?.status || 'unknown'
      };
    })
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  }
  const session = await getAdminSession();
  if (!session || !hasAdminPermission(session, 'can_manage_orders')) return accessDenied();

  let body: { inviteId?: unknown; decision?: unknown; note?: unknown };
  try {
    body = await request.json() as { inviteId?: unknown; decision?: unknown; note?: unknown };
  } catch {
    return NextResponse.json({ error: 'Choose a rider connection request and a decision.' }, { status: 400 });
  }

  const inviteId = typeof body.inviteId === 'string' ? body.inviteId : '';
  const decision = body.decision;
  const note = typeof body.note === 'string' ? body.note.trim() : '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(inviteId)
    || (decision !== 'approve' && decision !== 'reject')) {
    return NextResponse.json({ error: 'Choose a valid rider connection request and decision.' }, { status: 400 });
  }
  if (decision === 'reject' && (note.length < 5 || note.length > 500)) {
    return NextResponse.json({ error: 'Enter a rejection reason between 5 and 500 characters.' }, { status: 400 });
  }

  const database = createServerSupabaseClient();
  if (!database) {
    return NextResponse.json({ error: 'Server-side rider database access is not configured.' }, { status: 503 });
  }

  const { data: invite, error: inviteError } = await database.from('merchant_rider_invites')
    .select('id,application_id,rider_phone,status')
    .eq('id', inviteId)
    .maybeSingle();
  if (inviteError) return databaseError(inviteError, 'Loading request');
  if (!invite || invite.status !== 'awaiting_admin') {
    return NextResponse.json({ error: 'This request is no longer waiting for review.' }, { status: 409 });
  }

  const [{ data: merchant, error: merchantError }, { data: rider, error: riderError }] = await Promise.all([
    database.from('merchant_applications')
      .select('status')
      .eq('id', invite.application_id)
      .maybeSingle(),
    database.from('rider_status')
      .select('verification_status')
      .eq('rider_phone', invite.rider_phone)
      .maybeSingle()
  ]);
  if (merchantError) return databaseError(merchantError, 'Verifying merchant');
  if (riderError) return databaseError(riderError, 'Verifying rider');
  if (merchant?.status !== 'approved' || rider?.verification_status !== 'Verified') {
    return NextResponse.json({
      error: 'The merchant and rider must both remain approved/verified before this connection can be reviewed.'
    }, { status: 409 });
  }

  const { data: updated, error: updateError } = await database.from('merchant_rider_invites')
    .update({
      status: decision === 'approve' ? 'accepted' : 'rejected',
      reviewed_at: new Date().toISOString(),
      reviewed_by: session.email || session.role,
      review_note: note || null
    })
    .eq('id', inviteId)
    .eq('status', 'awaiting_admin')
    .select('id,status')
    .maybeSingle();
  if (updateError) return databaseError(updateError, 'Saving review');
  if (!updated) return NextResponse.json({ error: 'This request was already reviewed.' }, { status: 409 });

  return NextResponse.json({ request: updated }, {
    headers: { 'Cache-Control': 'private, no-store, max-age=0' }
  });
}
