import type { SupabaseClient } from '@supabase/supabase-js';

export type MerchantStaffRole = 'owner' | 'manager' | 'cashier';

export type MerchantStaffMembership = {
  id: string;
  application_id: string;
  user_id: string | null;
  email: string;
  role: MerchantStaffRole;
  status: 'active' | 'revoked';
  pin_hash: string | null;
};

export async function findMerchantStaffMembership(
  database: SupabaseClient,
  applicationId: string,
  userId: string,
  email: string | null
) {
  const { data: byUserId, error: userError } = await database
    .from('merchant_staff_memberships')
    .select('id, application_id, user_id, email, role, status, pin_hash')
    .eq('application_id', applicationId)
    .eq('user_id', userId)
    .eq('status', 'active')
    .maybeSingle();
  if (userError) throw userError;
  if (byUserId) return byUserId as MerchantStaffMembership;
  if (!email) return null;

  const normalizedEmail = email.trim().toLowerCase();
  const { data: byEmail, error: emailError } = await database
    .from('merchant_staff_memberships')
    .select('id, application_id, user_id, email, role, status, pin_hash')
    .eq('application_id', applicationId)
    .eq('email', normalizedEmail)
    .eq('status', 'active')
    .maybeSingle();
  if (emailError) throw emailError;
  if (!byEmail || (byEmail.user_id && byEmail.user_id !== userId)) return null;
  if (byEmail.user_id === userId) return byEmail as MerchantStaffMembership;

  const { data: linkedMembership, error: linkError } = await database
    .from('merchant_staff_memberships')
    .update({ user_id: userId, updated_at: new Date().toISOString() })
    .eq('id', byEmail.id)
    .is('user_id', null)
    .select('id, application_id, user_id, email, role, status, pin_hash')
    .maybeSingle();
  if (linkError) throw linkError;
  if (linkedMembership) return linkedMembership as MerchantStaffMembership;

  const { data: racedMembership, error: raceError } = await database
    .from('merchant_staff_memberships')
    .select('id, application_id, user_id, email, role, status, pin_hash')
    .eq('application_id', applicationId)
    .eq('user_id', userId)
    .eq('status', 'active')
    .maybeSingle();
  if (raceError) throw raceError;
  return racedMembership as MerchantStaffMembership | null;
}

export async function verifyMerchantStaffPin(
  database: SupabaseClient,
  applicationId: string,
  userId: string,
  pin: unknown
) {
  const { data, error } = await database.rpc('verify_merchant_staff_pin', {
    p_application_id: applicationId,
    p_user_id: userId,
    p_pin: typeof pin === 'string' ? pin : ''
  });
  if (error) throw error;
  const result = data as { ok?: unknown; locked_until?: unknown } | null;
  return {
    ok: result?.ok === true,
    lockedUntil: typeof result?.locked_until === 'string' ? result.locked_until : null
  };
}
