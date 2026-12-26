import { NextResponse } from 'next/server';
import { getAdminSession, hasAdminPermission, isSameOriginRequest } from '@/lib/adminAccess.server';
import { createServerSupabaseClient } from '@/lib/serverSupabase';
import { getPublicBaseUrl } from '@/lib/utils';
import { generateStaffPin, hashStaffPin, isValidStaffPin } from '@/lib/staffPin';

export const dynamic = 'force-dynamic';

const STAFF_ONLINE_WINDOW_MS = 2 * 60 * 1000;

const permissionFields = [
  'can_view_revenue',
  'can_manage_inventory',
  'can_manage_orders',
  'can_execute_payouts',
  'can_view_audit_logs',
  'can_manage_settings',
  'can_manage_staff',
  'can_view_sensitive_data',
  'can_manage_communications',
  'can_manage_marketing',
  'can_manage_kitchen'
] as const;
type StaffPermissionField = typeof permissionFields[number];

function isPermissionField(value: unknown): value is StaffPermissionField {
  return typeof value === 'string' && (permissionFields as readonly string[]).includes(value);
}

const allowedRoles = new Set(['STAFF', 'SUPER_ADMIN', 'OPERATIONS_ADMIN', 'FINANCE_ADMIN', 'SUPPORT_ADMIN', 'RIDER_MANAGER', 'VIEWER']);
type StaffPayload = Record<string, unknown>;
type AuthorizedStaffAdmin = {
  session: NonNullable<Awaited<ReturnType<typeof getAdminSession>>>;
  database: NonNullable<ReturnType<typeof createServerSupabaseClient>>;
};

async function authorize() {
  const session = await getAdminSession();
  if (!session) return { response: NextResponse.json({ error: 'Admin access required.' }, { status: 401 }) };
  if (!hasAdminPermission(session, 'can_manage_staff')) {
    return { response: NextResponse.json({ error: 'Staff management permission required.' }, { status: 403 }) };
  }
  const database = createServerSupabaseClient();
  if (!database) return { response: NextResponse.json({ error: 'Server-side staff database access is not configured.' }, { status: 503 }) };
  return { session, database };
}

function isStaffSecurityMigrationError(error: { code?: string; message?: string }) {
  return error.code === '42703' || error.code === 'PGRST204'
    || /staff_page_activity/i.test(error.message || '');
}

async function recordStaffSecurityAction(
  request: Request,
  access: AuthorizedStaffAdmin,
  action: string,
  staffId: string,
  details: Record<string, unknown>
) {
  const email = access.session.email || (access.session.role === 'owner' ? 'Owner (PIN)' : 'Admin');
  const actorId = access.session.staff_id || null;
  const { error } = await access.database.from('audit_logs').insert({
    staff_email: email,
    actor_id: actorId,
    action,
    details,
    resource_type: 'staff',
    resource_id: staffId,
    ip_address: request.headers.get('x-forwarded-for')?.split(',')[0]?.trim().slice(0, 100) || 'unknown',
    device_info: request.headers.get('user-agent')?.slice(0, 512) || 'Unknown'
  });
  if (error) {
    console.error('[AdminStaff] Could not record staff security action:', error);
    return false;
  }
  return true;
}

export async function GET(request: Request) {
  const access = await authorize();
  if ('response' in access) return access.response;
  const staffId = new URL(request.url).searchParams.get('id');
  if (staffId) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(staffId)) {
      return NextResponse.json({ error: 'A valid staff member ID is required.' }, { status: 400 });
    }
    const canViewAuditLogs = hasAdminPermission(access.session, 'can_view_audit_logs');
    const [{ data: member, error: memberError }, auditResult] = await Promise.all([
      access.database.from('staff')
        .select('id,email,role,status,last_activity_at,completed_tasks,overdue_tasks,sla_rating,created_at,access_suspended')
        .eq('id', staffId)
        .maybeSingle(),
      canViewAuditLogs
        ? access.database.from('audit_logs')
          .select('id,action,ip_address,device_info,created_at,details')
          .or(`actor_id.eq.${staffId},and(resource_type.eq.staff,resource_id.eq.${staffId})`)
          .order('created_at', { ascending: false })
          .limit(100)
        : Promise.resolve({ data: [], error: null })
    ]);
    if (memberError) {
      console.error('[AdminStaff] Could not load staff profile:', memberError);
      return NextResponse.json({
        error: isStaffSecurityMigrationError(memberError)
          ? 'Staff access controls are not installed. Apply supabase/STAFF_ACCESS_ACTIVITY_MIGRATION.sql.'
          : 'Staff profile could not be loaded. Check the staff database migrations and access.'
      }, { status: 503 });
    }
    if (!member) return NextResponse.json({ error: 'Staff member was not found.' }, { status: 404 });
    if (auditResult.error) {
      console.error('[AdminStaff] Could not load staff audit history:', auditResult.error);
      return NextResponse.json({ error: 'Staff profile loaded, but audit history could not be loaded. Check AUTH_SECURITY_MIGRATION.sql.' }, { status: 503 });
    }
    const { data: presence, error: presenceError } = await access.database.from('staff_page_activity')
      .select('last_seen_at,route')
      .eq('staff_id', staffId)
      .is('ended_at', null)
      .gt('last_seen_at', new Date(Date.now() - STAFF_ONLINE_WINDOW_MS).toISOString())
      .order('last_seen_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (presenceError) {
      console.error('[AdminStaff] Could not load staff presence:', presenceError);
      return NextResponse.json({
        error: isStaffSecurityMigrationError(presenceError)
          ? 'Staff activity storage is not installed. Apply supabase/STAFF_ACCESS_ACTIVITY_MIGRATION.sql.'
          : `Staff presence could not be loaded: ${presenceError.message}`
      }, { status: 503 });
    }
    const activityResult = canViewAuditLogs
      ? await access.database.from('staff_page_activity')
        .select('session_id,route,started_at,last_seen_at,ended_at,active_seconds')
        .eq('staff_id', staffId)
        .order('last_seen_at', { ascending: false })
        .limit(100)
      : { data: [], error: null };
    if (activityResult.error) {
      console.error('[AdminStaff] Could not load staff page activity:', activityResult.error);
      return NextResponse.json({
        error: isStaffSecurityMigrationError(activityResult.error)
          ? 'Staff activity storage is not installed. Apply supabase/STAFF_ACCESS_ACTIVITY_MIGRATION.sql.'
          : 'Staff activity could not be loaded.'
      }, { status: 503 });
    }
    const latestActivity = activityResult.data?.[0] ?? null;
    const { data: orders, error: ordersError } = await access.database.from('orders')
      .select('id,total_price,created_at,status')
      .eq('captured_by', member.email)
      .order('created_at', { ascending: false })
      .limit(100);
    if (ordersError) {
      console.error('[AdminStaff] Could not load staff order history:', ordersError);
      return NextResponse.json({ error: 'Staff profile loaded, but order history could not be loaded.' }, { status: 503 });
    }
    return NextResponse.json({
      staff: {
        ...member,
        is_online: Boolean(presence),
        current_route: presence?.route || latestActivity?.route || null,
        presence_last_seen_at: presence?.last_seen_at || latestActivity?.last_seen_at || null
      },
      logs: auditResult.data || [],
      activity: activityResult.data || [],
      orders: orders || [],
      auditLogsVisible: canViewAuditLogs
    }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
  }

  const { data, error } = await access.database
    .from('staff')
    .select('id, email, role, status, access_suspended, last_activity_at, completed_tasks, overdue_tasks, sla_rating, can_view_revenue, can_manage_inventory, can_manage_orders, can_execute_payouts, can_view_audit_logs, can_manage_settings, can_manage_staff, can_view_sensitive_data, can_manage_communications, can_manage_marketing, can_manage_kitchen, created_at')
    .order('created_at', { ascending: false });
  if (error) {
    console.error('[AdminStaff] Could not load staff:', error);
    return NextResponse.json({ error: error.code === '42P01' || error.code === 'PGRST205'
      ? 'Staff database schema is missing. Run supabase/FINAL_ESTABLISHMENT_SQL.sql, supabase/AUTH_SECURITY_MIGRATION.sql, and supabase/ADMIN_DASHBOARD_RECOVERY_MIGRATION.sql.'
      : isStaffSecurityMigrationError(error)
        ? 'Staff access controls are not installed. Apply supabase/STAFF_ACCESS_ACTIVITY_MIGRATION.sql.'
      : `Could not load team records: ${error.message}` }, { status: 500 });
  }
  const { data: presence, error: presenceError } = await access.database.from('staff_page_activity')
    .select('staff_id,last_seen_at,route')
    .is('ended_at', null)
    .gt('last_seen_at', new Date(Date.now() - STAFF_ONLINE_WINDOW_MS).toISOString());
  if (presenceError) {
    console.error('[AdminStaff] Could not load staff presence:', presenceError);
    return NextResponse.json({
      error: isStaffSecurityMigrationError(presenceError)
        ? 'Staff activity storage is not installed. Apply supabase/STAFF_ACCESS_ACTIVITY_MIGRATION.sql.'
        : `Staff presence could not be loaded: ${presenceError.message}`
    }, { status: 503 });
  }
  const presenceByStaff = new Map<string, { lastSeenAt: string; route: string }>();
  for (const session of presence || []) {
    const current = presenceByStaff.get(session.staff_id);
    if (!current || Date.parse(session.last_seen_at) > Date.parse(current.lastSeenAt)) {
      presenceByStaff.set(session.staff_id, {
        lastSeenAt: session.last_seen_at,
        route: session.route
      });
    }
  }
  if (new URL(request.url).searchParams.get('summary') === 'presence') {
    return NextResponse.json({
      onlineCount: presenceByStaff.size,
      totalCount: data?.length || 0
    }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
  }
  const staff = (data || []).map(member => {
    const presenceData = presenceByStaff.get(member.id);
    const staffWithPresence = {
      ...member,
      is_online: Boolean(presenceData),
      current_route: presenceData?.route || null,
      presence_last_seen_at: presenceData?.lastSeenAt || null
    };
    if (!['ADMIN', 'SUPER_ADMIN'].includes(String(member.role).toUpperCase())) return staffWithPresence;
    return {
      ...staffWithPresence,
      ...Object.fromEntries(permissionFields.map(permission => [permission, true]))
    };
  });
  return NextResponse.json({ staff }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
}

export async function POST(request: Request) {
  const access = await authorize();
  if ('response' in access) return access.response;
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  }
  let body: StaffPayload;
  try {
    body = await request.json() as StaffPayload;
  } catch {
    return NextResponse.json({ error: 'A valid staff member is required.' }, { status: 400 });
  }
  if (typeof body.action === 'string') {
    const id = typeof body.id === 'string' ? body.id : '';
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
      return NextResponse.json({ error: 'A valid staff ID is required.' }, { status: 400 });
    }
    const action = body.action;
    if (!['suspend', 'restore', 'revoke_sessions', 'reset_pin', 'send_password_reset'].includes(action)) {
      return NextResponse.json({ error: 'Unsupported staff security action.' }, { status: 400 });
    }

    const { data: member, error: memberError } = await access.database.from('staff')
      .select('id,email,role,access_suspended,session_version')
      .eq('id', id)
      .maybeSingle();
    if (memberError) {
      console.error('[AdminStaff] Could not load staff security target:', memberError);
      return NextResponse.json({
        error: isStaffSecurityMigrationError(memberError)
          ? 'Staff access controls are not installed. Apply supabase/STAFF_ACCESS_ACTIVITY_MIGRATION.sql.'
          : `Could not verify staff account: ${memberError.message}`
      }, { status: 503 });
    }
    if (!member) return NextResponse.json({ error: 'Staff member was not found.' }, { status: 404 });
    if (action === 'suspend' && access.session.staff_id === member.id) {
      return NextResponse.json({ error: 'You cannot suspend your own staff account.' }, { status: 409 });
    }

    const sessionVersion = Number(member.session_version);
    if (!Number.isSafeInteger(sessionVersion) || sessionVersion < 0 || sessionVersion >= 2_147_483_647) {
      return NextResponse.json({ error: 'Staff session version is invalid or exhausted.' }, { status: 409 });
    }
    const nextSessionVersion = sessionVersion + 1;
    let temporaryPin: string | undefined;
    let auditAction = '';
    let details: Record<string, unknown> = { email: member.email };

    if (action === 'send_password_reset') {
      const { error } = await access.database.auth.resetPasswordForEmail(member.email, {
        redirectTo: new URL(
          '/auth/reset-password?next=%2Flord%2Flogin%3Fmode%3Demail',
          getPublicBaseUrl()
        ).toString()
      });
      if (error) {
        console.error('[AdminStaff] Could not send staff password reset email:', error);
        return NextResponse.json({ error: `Could not send password reset email: ${error.message}` }, { status: 502 });
      }
      const { error: versionError } = await access.database.from('staff')
        .update({ session_version: nextSessionVersion })
        .eq('id', member.id);
      if (versionError) {
        console.error('[AdminStaff] Password reset email was sent but staff sessions could not be revoked:', versionError);
        return NextResponse.json({
          error: 'The reset email was sent, but existing sessions could not be revoked. Use Revoke All Sessions and verify the staff migration.'
        }, { status: 503 });
      }
      auditAction = 'STAFF_PASSWORD_RESET_SENT';
      details = { ...details, revokedSessions: true };
    } else if (action === 'reset_pin') {
      temporaryPin = generateStaffPin();
      const { error } = await access.database.from('staff').update({
        pin: await hashStaffPin(temporaryPin),
        session_version: nextSessionVersion
      }).eq('id', member.id);
      if (error) {
        console.error('[AdminStaff] Could not reset staff PIN:', error);
        return NextResponse.json({ error: `Could not reset staff PIN: ${error.message}` }, { status: 500 });
      }
      auditAction = 'STAFF_PIN_RESET';
      details = { ...details, revokedSessions: true };
    } else {
      const accessSuspended = action === 'suspend';
      const update = action === 'revoke_sessions'
        ? { session_version: nextSessionVersion }
        : { access_suspended: accessSuspended, session_version: nextSessionVersion };
      const { error } = await access.database.from('staff').update(update).eq('id', member.id);
      if (error) {
        console.error('[AdminStaff] Could not update staff access:', error);
        return NextResponse.json({ error: `Could not update staff access: ${error.message}` }, { status: 500 });
      }
      auditAction = action === 'revoke_sessions'
        ? 'STAFF_SESSIONS_REVOKED'
        : accessSuspended ? 'STAFF_ACCESS_SUSPENDED' : 'STAFF_ACCESS_RESTORED';
      details = {
        ...details,
        accessSuspended: action === 'revoke_sessions' ? member.access_suspended : accessSuspended,
        revokedSessions: true
      };
    }

    const auditSaved = await recordStaffSecurityAction(request, access, auditAction, member.id, details);
    if (!auditSaved) {
      return NextResponse.json({
        error: 'The security change was applied, but its audit record could not be written.'
      }, { status: 503 });
    }
    return NextResponse.json({
      success: true,
      staff: { id: member.id, email: member.email, access_suspended: action === 'suspend' ? true : action === 'restore' ? false : member.access_suspended },
      ...(temporaryPin ? { temporaryPin } : {})
    });
  }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const role = typeof body.role === 'string' ? body.role : '';
  const pin = typeof body.pin === 'string' ? body.pin.trim() : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !allowedRoles.has(role) || (pin && !isValidStaffPin(pin))) {
    return NextResponse.json({ error: 'Enter a valid email, role, and optional 6-12 digit PIN (not all one digit).' }, { status: 400 });
  }
  const { data: profile, error: profileError } = await access.database
    .from('profiles')
    .select('id')
    .ilike('email', email)
    .maybeSingle();
  if (profileError) {
    console.error('[AdminStaff] Could not resolve staff account:', profileError);
    return NextResponse.json({ error: `Could not find the account: ${profileError.message}` }, { status: 500 });
  }
  if (!profile) return NextResponse.json({ error: 'This person must create a customer account before staff access can be granted.' }, { status: 404 });

  const permissions: Record<string, boolean> = {};
  for (const field of permissionFields) {
    if (body[field] !== undefined && typeof body[field] !== 'boolean') {
      return NextResponse.json({ error: `Invalid staff permission: ${field}.` }, { status: 400 });
    }
    permissions[field] = body[field] === true;
  }
  const { error } = await access.database.from('staff').insert({
    id: profile.id,
    email,
    role,
    pin: pin ? await hashStaffPin(pin) : null,
    ...permissions
  });
  if (error) {
    console.error('[AdminStaff] Could not add staff member:', error);
    return NextResponse.json({ error: error.code === '23505' ? 'This account already has staff access.' : `Could not authorize staff: ${error.message}` }, { status: 500 });
  }
  return NextResponse.json({ success: true });
}

export async function PATCH(request: Request) {
  const access = await authorize();
  if ('response' in access) return access.response;
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  }
  let body: StaffPayload;
  try {
    body = await request.json() as StaffPayload;
  } catch {
    return NextResponse.json({ error: 'A valid permission update is required.' }, { status: 400 });
  }
  if (typeof body.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.id)
      || !isPermissionField(body.field)
      || typeof body.value !== 'boolean') {
    return NextResponse.json({ error: 'A valid staff ID and permission update are required.' }, { status: 400 });
  }
  const { data: member, error: memberError } = await access.database
    .from('staff')
    .select('email,role,can_view_revenue,can_manage_inventory,can_manage_orders,can_execute_payouts,can_view_audit_logs,can_manage_settings,can_manage_staff,can_view_sensitive_data,can_manage_communications,can_manage_marketing,can_manage_kitchen')
    .eq('id', body.id)
    .maybeSingle();
  if (memberError) {
    console.error('[AdminStaff] Could not check staff role before permission update:', memberError);
    return NextResponse.json({ error: `Could not verify staff role: ${memberError.message}` }, { status: 500 });
  }
  if (!member) return NextResponse.json({ error: 'Staff member was not found.' }, { status: 404 });
  if (['ADMIN', 'SUPER_ADMIN'].includes(String(member.role).toUpperCase())) {
    return NextResponse.json({ error: 'Permissions are assigned by the admin role and cannot be changed individually.' }, { status: 409 });
  }
  const previousValue = member[body.field] === true;
  if (previousValue === body.value) {
    return NextResponse.json({ success: true, changed: false });
  }
  const { error } = await access.database.from('staff').update({ [body.field]: body.value }).eq('id', body.id);
  if (error) {
    console.error('[AdminStaff] Could not update staff permission:', error);
    return NextResponse.json({ error: `Could not update permission: ${error.message}` }, { status: 500 });
  }
  const auditSaved = await recordStaffSecurityAction(
    request,
    access,
    'STAFF_PERMISSION_UPDATED',
    body.id,
    {
      email: member.email,
      permission: body.field,
      previousValue,
      newValue: body.value
    }
  );
  if (!auditSaved) {
    return NextResponse.json({
      error: 'The permission was changed, but its audit record could not be written.'
    }, { status: 503 });
  }
  return NextResponse.json({ success: true, changed: true });
}

export async function DELETE(request: Request) {
  const access = await authorize();
  if ('response' in access) return access.response;
  const id = new URL(request.url).searchParams.get('id') || '';
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: 'A valid staff ID is required.' }, { status: 400 });
  const { error } = await access.database.from('staff').delete().eq('id', id);
  if (error) {
    console.error('[AdminStaff] Could not revoke staff access:', error);
    return NextResponse.json({ error: `Could not revoke staff access: ${error.message}` }, { status: 500 });
  }
  return NextResponse.json({ success: true });
}
