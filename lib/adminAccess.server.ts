import 'server-only';

import { cookies } from 'next/headers';
import { verifySessionCookie } from '@/lib/adminAuth';
import { createServerSupabaseClient } from '@/lib/serverSupabase';

export type AdminPermission =
  | 'can_view_revenue'
  | 'can_manage_inventory'
  | 'can_manage_orders'
  | 'can_execute_payouts'
  | 'can_view_audit_logs'
  | 'can_manage_settings'
  | 'can_manage_staff'
  | 'can_manage_kitchen'
  | 'can_view_sensitive_data'
  | 'can_manage_communications'
  | 'can_manage_marketing';

export async function getAdminSession() {
  const cookieStore = await cookies();
  const session = await verifySessionCookie(cookieStore.get('admin_session')?.value);
  if (!session || session.role === 'owner' || session.role === 'supplier') return session;

  const database = createServerSupabaseClient();
  if (!database) throw new Error('Live staff permission checks are not configured on the server.');
  if (!session.staff_id && !session.email) return null;

  let query = database.from('staff')
    .select('id,role,access_suspended,session_version,can_view_revenue,can_manage_inventory,can_manage_orders,can_execute_payouts,can_view_audit_logs,can_manage_settings,can_manage_staff,can_view_sensitive_data,can_manage_communications,can_manage_marketing,can_manage_kitchen');
  if (session.staff_id) {
    query = query.eq('id', session.staff_id);
  } else if (session.email) {
    query = query.eq('email', session.email);
  } else {
    return null;
  }
  const { data: staff, error } = await query.maybeSingle();
  if (error) {
    console.error('[AdminAccess] Could not load live staff permissions:', error);
    if (error.code === '42703' || error.code === 'PGRST204') {
      throw new Error('Live staff permissions are not installed. Apply supabase/STAFF_ACCESS_ACTIVITY_MIGRATION.sql.');
    }
    throw new Error(`Live staff permissions could not be loaded: ${error.message}`);
  }
  if (!staff
      || staff.access_suspended
      || staff.session_version !== (session.session_version ?? 0)) return null;

  const role = String(staff.role || session.role).trim().toLowerCase();
  const fullAdmin = role === 'admin' || role === 'super_admin';
  const communications = staff.can_manage_communications === true;
  const marketing = staff.can_manage_marketing === true;
  const permissions: Record<string, boolean | string[]> = {
    ...session.permissions,
    can_view_revenue: staff.can_view_revenue === true,
    can_manage_inventory: staff.can_manage_inventory === true,
    can_manage_orders: staff.can_manage_orders === true,
    can_delete_items: false,
    can_execute_payouts: staff.can_execute_payouts === true,
    can_view_audit_logs: staff.can_view_audit_logs === true,
    can_manage_settings: staff.can_manage_settings === true,
    can_manage_staff: staff.can_manage_staff === true,
    can_view_sensitive_data: staff.can_view_sensitive_data === true,
    can_view_sensitive_rider_data: staff.can_view_sensitive_data === true,
    can_manage_communications: communications,
    can_manage_customer_care: communications,
    can_manage_broadcast: communications,
    can_manage_marketing: marketing,
    can_manage_affiliates: marketing,
    can_manage_blog: marketing,
    can_manage_media: marketing,
    can_manage_kitchen: staff.can_manage_kitchen === true,
    is_administrator: fullAdmin
  };
  if (fullAdmin) {
    for (const permission of Object.keys(permissions)) permissions[permission] = true;
    permissions.is_administrator = true;
  }
  return {
    ...session,
    role: fullAdmin ? 'admin' : role,
    permissions,
    staff_id: staff.id,
    session_version: staff.session_version
  };
}

export function hasAdminPermission(
  session: Awaited<ReturnType<typeof getAdminSession>>,
  permission: AdminPermission
): boolean {
  return Boolean(
    session &&
    (['owner', 'admin', 'super_admin'].includes(session.role.toLowerCase()) || session.permissions[permission] === true)
  );
}

export function isSameOriginRequest(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return false;

  try {
    const requestUrl = new URL(request.url);
    const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
    const host = forwardedHost || request.headers.get('host') || requestUrl.host;
    const forwardedProtocol = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
    const protocol = forwardedProtocol ? `${forwardedProtocol.replace(/:$/, '')}:` : requestUrl.protocol;
    if (!['http:', 'https:'].includes(protocol)) return false;

    const originUrl = new URL(origin);
    return originUrl.protocol === protocol
      && originUrl.host.toLowerCase() === host.toLowerCase()
      && !originUrl.username
      && !originUrl.password
      && originUrl.pathname === '/'
      && !originUrl.search
      && !originUrl.hash;
  } catch {
    return false;
  }
}

export function isInternalRequest(request: Request): boolean {
  const secret = process.env.INTERNAL_API_SECRET?.trim() || process.env.ADMIN_PASSWORD?.trim();
  const value = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  if (!secret || value.length !== secret.length) return false;

  let difference = 0;
  for (let index = 0; index < secret.length; index++) {
    difference |= secret.charCodeAt(index) ^ value.charCodeAt(index);
  }
  return difference === 0;
}
