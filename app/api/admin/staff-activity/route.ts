import { NextResponse } from 'next/server';
import { getAdminSession, isSameOriginRequest } from '@/lib/adminAccess.server';
import { createServerSupabaseClient } from '@/lib/serverSupabase';

export const dynamic = 'force-dynamic';

const SESSION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PERMISSION_FIELDS = [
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
function sanitizeRoute(value: unknown) {
  if (typeof value !== 'string' || value.length > 1000 || !value.startsWith('/lord')) return null;
  const pathname = value.split(/[?#]/, 1)[0];
  if (pathname !== '/lord' && !pathname.startsWith('/lord/')) return null;
  const segments = pathname.split('/');
  const safeSegments = segments.map((segment, index) => {
    if (!segment) return '';
    if (index > 1 && (
      /^[0-9]+$/.test(segment)
      || /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(segment)
      || segment.includes('@')
      || segment.length > 60
      || !/^[a-z0-9._~-]+$/i.test(segment)
    )) return ':id';
    return segment;
  });
  return safeSegments.join('/').slice(0, 200);
}

function sanitizeMutationTarget(value: unknown) {
  if (typeof value !== 'string' || value.length > 1000) return null;
  const pathname = value.split(/[?#]/, 1)[0];
  if (
    (!pathname.startsWith('/api/admin/') && !pathname.startsWith('/rest/v1/'))
    || ['/api/admin/audit-logs', '/api/admin/staff-activity', '/api/admin/login', '/api/admin/logout', '/api/admin/staff'].includes(pathname)
    || pathname.startsWith('/api/admin/staff/')
    || pathname.startsWith('/rest/v1/audit_logs')
  ) return null;
  const segments = pathname.split('/');
  const safeSegments = segments.map((segment, index) => {
    if (!segment) return '';
    if (index > 3 && (
      /^[0-9]+$/.test(segment)
      || /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(segment)
      || segment.includes('@')
      || segment.length > 60
      || !/^[a-z0-9._~-]+$/i.test(segment)
    )) return ':id';
    return segment;
  });
  const safePath = safeSegments.join('/');
  return safePath.length <= 300 ? safePath : null;
}

function migrationError(error: { code?: string; message?: string }) {
  return error.code === '42P01' || error.code === 'PGRST205'
    || error.code === '42703' || error.code === 'PGRST204'
    || /staff_page_activity/i.test(error.message || '');
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  }
  const session = await getAdminSession();
  if (!session || session.role === 'owner') {
    return NextResponse.json({ error: 'Staff activity tracking requires a staff session.' }, { status: 403 });
  }
  const database = createServerSupabaseClient();
  if (!database) {
    return NextResponse.json({ error: 'Staff activity database access is not configured.' }, { status: 503 });
  }

  let body: {
    event?: unknown;
    sessionId?: unknown;
    route?: unknown;
    activeSeconds?: unknown;
    mutation?: unknown;
  };
  try {
    const text = await request.text();
    if (text.length > 4096) return NextResponse.json({ error: 'Activity event is too large.' }, { status: 413 });
    body = JSON.parse(text) as typeof body;
  } catch {
    return NextResponse.json({ error: 'A valid staff activity event is required.' }, { status: 400 });
  }
  const event = body.event;
  const sessionId = typeof body.sessionId === 'string' ? body.sessionId : '';
  const route = sanitizeRoute(body.route);
  const activeSeconds = body.activeSeconds === undefined ? 0 : body.activeSeconds;
  const mutation = typeof body.mutation === 'object' && body.mutation !== null && !Array.isArray(body.mutation)
    ? body.mutation as Record<string, unknown>
    : null;
  const method = mutation?.method;
  const target = sanitizeMutationTarget(mutation?.target);
  const source = mutation?.source;
  const status = mutation?.status;
  const resourceIdValue = mutation?.resourceId;
  const resourceId = typeof resourceIdValue === 'string'
      && (/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(resourceIdValue) || /^\d{1,20}$/.test(resourceIdValue))
    ? resourceIdValue
    : null;
  if (
    !['start', 'heartbeat', 'end', 'action'].includes(String(event))
    || !SESSION_ID_PATTERN.test(sessionId)
    || !route
    || !Number.isSafeInteger(activeSeconds)
    || (activeSeconds as number) < 0
    || (activeSeconds as number) > 60
    || (event === 'action' && (
      !['POST', 'PUT', 'PATCH', 'DELETE'].includes(String(method))
      || !target
      || !['admin_api', 'supabase_rest'].includes(String(source))
      || !Number.isSafeInteger(status)
      || ((status as number) !== 0 && (status as number) < 100)
      || (status as number) > 599
    ))
  ) {
    return NextResponse.json({ error: 'Invalid staff activity event.' }, { status: 400 });
  }

  let staffQuery = database.from('staff')
    .select('id,role,access_suspended,session_version,can_view_revenue,can_manage_inventory,can_manage_orders,can_execute_payouts,can_view_audit_logs,can_manage_settings,can_manage_staff,can_view_sensitive_data,can_manage_communications,can_manage_marketing,can_manage_kitchen');
  staffQuery = session.staff_id
    ? staffQuery.eq('id', session.staff_id)
    : session.email ? staffQuery.eq('email', session.email) : staffQuery.eq('id', '');
  const { data: staff, error: staffError } = await staffQuery.maybeSingle();
  if (staffError) {
    console.error('[StaffActivity] Could not verify staff identity:', staffError);
    return NextResponse.json({
      error: migrationError(staffError)
        ? 'Staff access controls are not installed. Apply supabase/STAFF_ACCESS_ACTIVITY_MIGRATION.sql.'
        : 'Staff activity could not verify the signed-in account.'
    }, { status: 503 });
  }
  if (
    !staff
    || staff.access_suspended
    || staff.session_version !== (session.session_version ?? 0)
  ) {
    return NextResponse.json({ error: 'Staff access is not active.' }, { status: 401 });
  }
  const permissionSignature = JSON.stringify([
    staff.role,
    ...PERMISSION_FIELDS.map(field => staff[field] === true)
  ]);

  if (event === 'action') {
    const action = method === 'DELETE'
      ? 'ADMIN_RESOURCE_DELETE'
      : method === 'PATCH' || method === 'PUT'
        ? 'ADMIN_RESOURCE_UPDATE'
        : 'ADMIN_RESOURCE_WRITE';
    const resourceType = target?.split('/').filter(Boolean)[2] || 'admin';
    const { error } = await database.from('audit_logs').insert({
      staff_email: session.email || 'Admin',
      actor_id: staff.id,
      actor_type: 'staff',
      actor_label: session.email || 'Staff',
      actor_role: staff.role,
      action,
      outcome: status === 0
        ? 'UNKNOWN'
        : (status as number) >= 200 && (status as number) < 300 ? 'SUCCESS' : 'FAILURE',
      details: { page: route, target, method, source, status },
      resource_type: resourceType.slice(0, 100),
      resource_id: resourceId,
      ip_address: request.headers.get('x-forwarded-for')?.split(',')[0]?.trim().slice(0, 100) || 'unknown',
      device_info: request.headers.get('user-agent')?.slice(0, 512) || 'Unknown'
    });
    if (error) {
      console.error('[StaffActivity] Could not record admin mutation:', error);
      return NextResponse.json({ error: `Could not record admin mutation: ${error.message}` }, { status: 503 });
    }
    return NextResponse.json(
      { success: true, permissionSignature },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }

  if (event === 'start') {
    const { error } = await database.from('staff_page_activity').insert({
      session_id: sessionId,
      staff_id: staff.id,
      route
    });
    if (error) {
      console.error('[StaffActivity] Could not start staff activity session:', error);
      return NextResponse.json({
        error: migrationError(error)
          ? 'Staff activity storage is not installed. Apply supabase/STAFF_ACCESS_ACTIVITY_MIGRATION.sql.'
          : `Could not start staff activity tracking: ${error.message}`
      }, { status: 503 });
    }
    return NextResponse.json(
      { success: true, permissionSignature },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const { data: activity, error: activityError } = await database.from('staff_page_activity')
    .select('staff_id,active_seconds,ended_at')
    .eq('session_id', sessionId)
    .maybeSingle();
  if (activityError) {
    console.error('[StaffActivity] Could not load staff activity session:', activityError);
    return NextResponse.json({
      error: migrationError(activityError)
        ? 'Staff activity storage is not installed. Apply supabase/STAFF_ACCESS_ACTIVITY_MIGRATION.sql.'
        : `Could not update staff activity: ${activityError.message}`
    }, { status: 503 });
  }
  if (!activity || activity.staff_id !== staff.id) {
    return NextResponse.json({ error: 'Staff activity session was not found.' }, { status: 404 });
  }
  if (activity.ended_at) {
    return NextResponse.json(
      { success: true, permissionSignature },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const update = {
    route,
    last_seen_at: new Date().toISOString(),
    active_seconds: Math.min(86_400, activity.active_seconds + (activeSeconds as number)),
    ...(event === 'end' ? { ended_at: new Date().toISOString() } : {})
  };
  const { error: updateError } = await database.from('staff_page_activity')
    .update(update)
    .eq('session_id', sessionId)
    .eq('staff_id', staff.id)
    .is('ended_at', null);
  if (updateError) {
    console.error('[StaffActivity] Could not save staff activity:', updateError);
    return NextResponse.json({ error: `Could not save staff activity: ${updateError.message}` }, { status: 503 });
  }
  return NextResponse.json(
    { success: true, permissionSignature },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
