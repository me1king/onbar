import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { getAdminSession, hasAdminPermission } from '@/lib/adminAccess.server';
import { findMerchantStaffMembership, verifyMerchantStaffPin } from '@/lib/merchantStaff.server';
import { createServerSupabaseClient } from '@/lib/serverSupabase';

type MerchantUser = { id: string; email: string; isAdmin?: boolean };
type MerchantClients = { auth: SupabaseClient; database: SupabaseClient };

function getClients(): MerchantClients | null {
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

export async function getReelStudioAccount(request: Request) {
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) {
    const session = await getAdminSession();
    if (!session) return { response: NextResponse.json({ error: 'Sign in to open Reelhouse.' }, { status: 401 }) };
    if (!hasAdminPermission(session, 'can_manage_marketing')) {
      return { response: NextResponse.json({ error: 'Marketing permission is required.' }, { status: 403 }) };
    }
    const database = createServerSupabaseClient();
    if (!database) {
      return { response: NextResponse.json({ error: 'Reelhouse services are not configured.' }, { status: 503 }) };
    }
    const email = session.email?.trim().toLowerCase();
    if (!email) {
      return { response: NextResponse.json({ error: 'A named admin account is required for Reelhouse changes.' }, { status: 403 }) };
    }
    return { database, user: { id: '', email, isAdmin: true } as MerchantUser };
  }
  const clients = getClients();
  if (!clients) {
    return { response: NextResponse.json({ error: 'Reelhouse services are not configured.' }, { status: 503 }) };
  }
  const { data, error } = await clients.auth.auth.getUser(token);
  const user = data.user;
  const email = user?.email && (user.email_confirmed_at || user.confirmed_at)
    ? user.email.trim().toLowerCase()
    : '';
  if (error || !user || !email) {
    return { response: NextResponse.json({ error: 'A verified merchant owner account is required.' }, { status: 401 }) };
  }
  return { database: clients.database, user: { id: user.id, email } as MerchantUser };
}

export async function getReelStudioApplication(
  database: SupabaseClient,
  applicationId: string,
  user: MerchantUser
) {
  if (user.isAdmin) {
    const { data: application, error } = await database
      .from('merchant_applications')
      .select('id,business_name,trading_name,status,account_user_id,email')
      .eq('id', applicationId)
      .maybeSingle();
    if (error) throw error;
    return { application, role: application ? 'owner' as const : null };
  }

  const { data: byUser, error: userError } = await database
    .from('merchant_applications')
    .select('id,business_name,trading_name,status,account_user_id,email')
    .eq('id', applicationId)
    .eq('account_user_id', user.id)
    .maybeSingle();
  if (userError) throw userError;
  if (byUser) return { application: byUser, role: 'owner' as const };

  const { data: byEmail, error: emailError } = await database
    .from('merchant_applications')
    .select('id,business_name,trading_name,status,account_user_id,email')
    .eq('id', applicationId)
    .eq('email', user.email)
    .maybeSingle();
  if (emailError) throw emailError;
  if (byEmail) return { application: byEmail, role: 'owner' as const };

  const membership = await findMerchantStaffMembership(database, applicationId, user.id, user.email);
  if (!membership || membership.role === 'cashier') return { application: null, role: null };
  const { data: application, error } = await database
    .from('merchant_applications')
    .select('id,business_name,trading_name,status,account_user_id,email')
    .eq('id', applicationId)
    .maybeSingle();
  if (error) throw error;
  return { application, role: membership.role, membership };
}

export async function verifyReelStudioMutation(
  database: SupabaseClient,
  applicationId: string,
  user: MerchantUser,
  role: 'owner' | 'manager' | null,
  pin: unknown
) {
  if (role === 'owner') return { ok: true as const };
  if (role !== 'manager') {
    return { ok: false as const, error: 'Manager access is required for this Reelhouse action.', status: 403 };
  }
  const membership = await findMerchantStaffMembership(database, applicationId, user.id, user.email);
  if (!membership || membership.role !== 'manager') {
    return { ok: false as const, error: 'That manager role is no longer active.', status: 403 };
  }
  if (!membership.pin_hash) {
    return { ok: false as const, error: 'Set your six-digit staff PIN in Merchant → Team before changing Reelhouse data.', status: 428 };
  }
  const result = await verifyMerchantStaffPin(database, applicationId, user.id, pin);
  if (!result.ok) {
    return {
      ok: false as const,
      error: result.lockedUntil
        ? 'Staff PIN entry is locked for 15 minutes after repeated failed attempts.'
        : 'Enter your correct six-digit staff PIN to confirm this action.',
      status: result.lockedUntil ? 429 : 401
    };
  }
  return { ok: true as const };
}

export function isReelStudioSchemaMissing(error: { code?: string; message?: string }) {
  return ['42P01', 'PGRST202', 'PGRST205'].includes(error.code || '')
    || /merchant_reel_(assets|projects|posts|brand_settings|events)|merchant-reel-media|schema cache/i.test(error.message || '');
}

export function reelStudioUnavailable(error: unknown) {
  const databaseError = error as { code?: string; message?: string };
  console.error('[Reelhouse] Request failed:', error);
  return NextResponse.json({
    error: isReelStudioSchemaMissing(databaseError)
      ? 'Reelhouse storage is not installed. Apply supabase/MERCHANT_REEL_STUDIO_MIGRATION.sql.'
      : 'Reelhouse could not complete this request. Refresh and try again.'
  }, { status: 503 });
}
