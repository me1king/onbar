import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { findMerchantStaffMembership, verifyMerchantStaffPin } from '@/lib/merchantStaff.server';
import { getMerchantPlanAccess } from '@/lib/merchantPlanAccess.server';

export const dynamic = 'force-dynamic';

type StaffClients = { auth: SupabaseClient; database: SupabaseClient };
type StaffContext = { userId: string; email: string; actor: string; database: SupabaseClient };

function getClients(): StaffClients | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const publicKey = (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)?.trim();
  if (!url || !serviceKey || !publicKey) return null;
  const options = { auth: { autoRefreshToken: false, persistSession: false } };
  return {
    auth: createClient(url, publicKey, options),
    database: createClient(url, serviceKey, options)
  };
}

async function getContext(request: Request, clients: StaffClients): Promise<StaffContext | null> {
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return null;
  const { data, error } = await clients.auth.auth.getUser(token);
  if (error || !data.user?.email || !data.user.email_confirmed_at) return null;
  const email = data.user.email.trim().toLowerCase();
  return {
    userId: data.user.id,
    email,
    actor: email,
    database: clients.database
  };
}

async function getApplicationAccess(context: StaffContext, applicationId: unknown) {
  if (typeof applicationId !== 'string'
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(applicationId)) {
    return { application: null, role: null, error: null };
  }
  const { data: application, error } = await context.database
    .from('merchant_applications')
    .select('id, business_name, business_type, vendor_type, status, account_user_id, email')
    .eq('id', applicationId)
    .maybeSingle();
  if (error || !application) return { application: null, role: null, error };
  if (application.account_user_id === context.userId
    || String(application.email || '').trim().toLowerCase() === context.email) {
    return { application, role: 'owner' as const, error: null };
  }
  const membership = await findMerchantStaffMembership(
    context.database,
    applicationId,
    context.userId,
    context.email
  );
  if (!membership) return { application: null, role: null, error: null };
  return { application, role: membership.role, error: null };
}

function migrationUnavailable(error: unknown) {
  return error instanceof Error && /merchant_staff_memberships|verify_merchant_staff_pin|set_merchant_staff_pin|reset_merchant_staff_pin|schema cache|does not exist/i.test(error.message);
}

export async function GET(request: Request) {
  const clients = getClients();
  if (!clients) return NextResponse.json({ error: 'Merchant staff access is not configured.' }, { status: 503 });
  const context = await getContext(request, clients);
  if (!context) return NextResponse.json({ error: 'Sign in with a verified OnBar account to manage merchant staff.' }, { status: 401 });

  try {
    const applicationId = new URL(request.url).searchParams.get('applicationId');
    if (!applicationId) {
      const { data: ownedById, error: ownerIdError } = await context.database
        .from('merchant_applications')
        .select('id, business_name, status, account_user_id, email')
        .eq('account_user_id', context.userId)
        .eq('status', 'approved')
        .limit(25);
      if (ownerIdError) throw ownerIdError;
      const { data: ownedByEmail, error: ownerEmailError } = await context.database
        .from('merchant_applications')
        .select('id, business_name, status, account_user_id, email')
        .eq('email', context.email)
        .eq('status', 'approved')
        .limit(25);
      if (ownerEmailError) throw ownerEmailError;
      const { data: membershipsById, error: membershipIdError } = await context.database
        .from('merchant_staff_memberships')
        .select('application_id, role, status, user_id')
        .eq('user_id', context.userId)
        .eq('status', 'active');
      if (membershipIdError) throw membershipIdError;
      const { data: membershipsByEmail, error: membershipEmailError } = await context.database
        .from('merchant_staff_memberships')
        .select('application_id, role, status, user_id')
        .eq('email', context.email)
        .eq('status', 'active');
      if (membershipEmailError) throw membershipEmailError;
      const roleByApplication = new Map<string, string>();
      for (const membership of [...(membershipsByEmail || []), ...(membershipsById || [])]) {
        if (!membership.user_id || membership.user_id === context.userId || membershipsById?.some(row => row.application_id === membership.application_id)) {
          roleByApplication.set(membership.application_id, membership.role);
        }
      }
      const ownerRows = [...(ownedById || []), ...(ownedByEmail || [])];
      const byId = new Map(ownerRows.map(row => [row.id, row]));
      const assignedIds = [...roleByApplication.keys()].filter(id => !byId.has(id));
      let assignedRows: typeof ownerRows = [];
      if (assignedIds.length) {
        const { data, error: assignedError } = await context.database
          .from('merchant_applications')
          .select('id, business_name, status, account_user_id, email')
          .in('id', assignedIds)
          .eq('status', 'approved');
        if (assignedError) throw assignedError;
        assignedRows = data || [];
      }
      const applications = [...byId.values(), ...assignedRows];
      const planResults = await Promise.all(applications.map(async application => ({
        application,
        access: await getMerchantPlanAccess(context.database, application.id)
      })));
      const entitledApplications = planResults
        .filter(result => result.access.features.staffManagement)
        .map(result => result.application);
      if (!entitledApplications.length && applications.length) {
        return NextResponse.json({ error: 'Staff management requires an active Growth or Multi-location subscription. Review plans at /merchant/billing.' }, { status: 403 });
      }
      return NextResponse.json({
        locations: entitledApplications.map(application => ({
          id: application.id,
          businessName: application.business_name,
          role: byId.has(application.id) ? 'owner' : roleByApplication.get(application.id) || 'cashier'
        }))
      }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
    }

    const { application, role, error } = await getApplicationAccess(context, applicationId);
    if (error) throw error;
    if (!application || !role) return NextResponse.json({ error: 'This location is not linked to your verified account.' }, { status: 404 });
    const planAccess = await getMerchantPlanAccess(context.database, application.id);
    if (!planAccess.features.staffManagement) {
      return NextResponse.json({ error: 'Staff management requires an active Growth or Multi-location subscription. Review plans at /merchant/billing.' }, { status: 403 });
    }

    const ownMembership = role === 'owner'
      ? null
      : await findMerchantStaffMembership(context.database, application.id, context.userId, context.email);
    if (role === 'owner') {
      const { data: members, error: membersError } = await context.database
        .from('merchant_staff_memberships')
        .select('id, email, role, status, pin_hash, created_at, pin_updated_at')
        .eq('application_id', application.id)
        .order('created_at', { ascending: true });
      if (membersError) throw membersError;
      const { data: auditEvents, error: auditError } = await context.database
        .from('merchant_application_events')
        .select('id, event_type, actor, details, created_at')
        .eq('application_id', application.id)
        .in('event_type', ['staff_member_added', 'staff_role_changed', 'staff_access_revoked', 'staff_pin_set', 'staff_pin_reset'])
        .order('created_at', { ascending: false })
        .limit(100);
      if (auditError) throw auditError;
      return NextResponse.json({
        application: { id: application.id, businessName: application.business_name, status: application.status },
        role,
        members: (members || []).map(member => ({
          id: member.id,
          email: member.email,
          role: member.role,
          status: member.status,
          pinConfigured: Boolean(member.pin_hash),
          createdAt: member.created_at,
          pinUpdatedAt: member.pin_updated_at
        })),
        auditEvents: auditEvents || []
      }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
    }

    return NextResponse.json({
      application: { id: application.id, businessName: application.business_name, status: application.status },
      role,
      pinConfigured: Boolean(ownMembership?.pin_hash)
    }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
  } catch (error) {
    console.error('[MerchantStaff] Could not load staff workspace:', error);
    return NextResponse.json({
      error: migrationUnavailable(error)
        ? 'Merchant staff roles are not installed. Apply supabase/MERCHANT_STAFF_ROLES_MIGRATION.sql.'
        : 'Merchant staff access could not be verified.'
    }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const clients = getClients();
  if (!clients) return NextResponse.json({ error: 'Merchant staff access is not configured.' }, { status: 503 });
  const context = await getContext(request, clients);
  if (!context) return NextResponse.json({ error: 'Sign in with a verified OnBar account to manage merchant staff.' }, { status: 401 });

  let body: Record<string, unknown>;
  try {
    body = await request.json() as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'A valid request body is required.' }, { status: 400 });
  }
  const { application, role, error: accessError } = await getApplicationAccess(context, body.applicationId);
  if (accessError) {
    console.error('[MerchantStaff] Could not verify location access:', accessError);
    return NextResponse.json({ error: 'Business access could not be verified.' }, { status: 503 });
  }
  if (!application || !role) return NextResponse.json({ error: 'This location is not linked to your verified account.' }, { status: 404 });
  if (application.status !== 'approved') return NextResponse.json({ error: 'Staff management is available after business approval.' }, { status: 403 });

  try {
    const planAccess = await getMerchantPlanAccess(context.database, application.id);
    if (!planAccess.features.staffManagement) {
      return NextResponse.json({ error: 'Staff management requires an active Growth or Multi-location subscription. Review plans at /merchant/billing.' }, { status: 403 });
    }
    if (body.action === 'reset-pin') {
      if (role !== 'owner') return NextResponse.json({ error: 'Only the business owner can reset a staff PIN.' }, { status: 403 });
      const membershipId = typeof body.membershipId === 'string' ? body.membershipId : '';
      if (!/^[0-9a-f-]{36}$/i.test(membershipId)) {
        return NextResponse.json({ error: 'Choose a valid staff membership.' }, { status: 400 });
      }
      const { data: reset, error: resetError } = await context.database.rpc('reset_merchant_staff_pin', {
        p_application_id: application.id,
        p_membership_id: membershipId,
        p_actor_user_id: context.userId,
        p_actor_email: context.email
      });
      if (resetError) throw resetError;
      if (reset !== true) return NextResponse.json({ error: 'That staff PIN could not be reset.' }, { status: 404 });
      const { data: member, error: memberError } = await context.database.from('merchant_staff_memberships')
        .select('id, email')
        .eq('application_id', application.id)
        .eq('id', membershipId)
        .maybeSingle();
      if (memberError) throw memberError;
      const { error: auditError } = await context.database.from('merchant_application_events').insert({
        application_id: application.id,
        event_type: 'staff_pin_reset',
        actor: context.actor,
        details: { membership_id: membershipId, email: member?.email || null }
      });
      if (auditError) {
        console.error('[MerchantStaff] PIN was reset but audit event failed:', auditError);
        return NextResponse.json({ error: 'PIN was reset, but its audit event could not be recorded. Contact support before retrying.' }, { status: 503 });
      }
      return NextResponse.json({ reset: true });
    }

    if (body.action === 'set-pin' || body.action === 'verify-pin') {
      const membership = role === 'owner'
        ? null
        : await findMerchantStaffMembership(context.database, application.id, context.userId, context.email);
      if (!membership || !['manager', 'cashier'].includes(membership.role)) {
        return NextResponse.json({ error: 'Only an assigned manager or cashier can manage a staff PIN.' }, { status: 403 });
      }

      if (body.action === 'verify-pin') {
        const verification = await verifyMerchantStaffPin(context.database, application.id, context.userId, body.pin);
        if (!verification.ok) {
          return NextResponse.json({
            error: verification.lockedUntil
              ? `PIN entry is locked until ${new Date(verification.lockedUntil).toLocaleTimeString()}.`
              : 'The PIN is incorrect.'
          }, { status: verification.lockedUntil ? 429 : 401 });
        }
        return NextResponse.json({ verified: true });
      }

      const pin = body.pin;
      if (typeof pin !== 'string' || !/^\d{6}$/.test(pin)
        || /^(\d)\1{5}$/.test(pin)
        || ['012345', '123456', '654321', '543210'].includes(pin)) {
        return NextResponse.json({ error: 'Choose a non-obvious PIN with six digits.' }, { status: 400 });
      }
      if (membership.pin_hash) {
        const currentPin = await verifyMerchantStaffPin(context.database, application.id, context.userId, body.currentPin);
        if (!currentPin.ok) {
          return NextResponse.json({
            error: currentPin.lockedUntil
              ? 'PIN entry is temporarily locked after too many failed attempts.'
              : 'Enter your current PIN to change it.'
          }, { status: currentPin.lockedUntil ? 429 : 401 });
        }
      }
      const { data: saved, error: saveError } = await context.database.rpc('set_merchant_staff_pin', {
        p_application_id: application.id,
        p_user_id: context.userId,
        p_pin: pin
      });
      if (saveError) throw saveError;
      if (saved !== true) return NextResponse.json({ error: 'The staff PIN could not be saved for this account.' }, { status: 403 });
      const { error: auditError } = await context.database.from('merchant_application_events').insert({
        application_id: application.id,
        event_type: 'staff_pin_set',
        actor: context.actor,
        details: { role: membership.role }
      });
      if (auditError) {
        console.error('[MerchantStaff] PIN saved but audit event failed:', auditError);
        return NextResponse.json({ error: 'PIN was saved, but its audit event could not be recorded. Contact support before retrying.' }, { status: 503 });
      }
      return NextResponse.json({ saved: true });
    }

    if (role !== 'owner') return NextResponse.json({ error: 'Only the business owner can manage staff access.' }, { status: 403 });

    if (body.action === 'add') {
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const staffRole = body.role;
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
        || email.length > 254
        || (staffRole !== 'manager' && staffRole !== 'cashier')) {
        return NextResponse.json({ error: 'Enter a valid staff email and choose manager or cashier.' }, { status: 400 });
      }
      if (email === context.email) return NextResponse.json({ error: 'The owner account already has full owner access.' }, { status: 409 });
      const { data: existingMember, error: existingError } = await context.database
        .from('merchant_staff_memberships')
        .select('id, status')
        .eq('application_id', application.id)
        .eq('email', email)
        .maybeSingle();
      if (existingError) throw existingError;
      if (existingMember?.status === 'active') {
        return NextResponse.json({ error: 'That employee already has access to this location.' }, { status: 409 });
      }

      const staffData = {
        application_id: application.id,
        user_id: null,
        email,
        role: staffRole,
        status: 'active',
        pin_hash: null,
        pin_failed_attempts: 0,
        pin_locked_until: null,
        pin_updated_at: null,
        created_by: context.userId,
        updated_at: new Date().toISOString()
      };
      const { data: member, error: memberError } = existingMember
        ? await context.database.from('merchant_staff_memberships')
          .update(staffData)
          .eq('id', existingMember.id)
          .select('id, email, role, status, created_at')
          .single()
        : await context.database.from('merchant_staff_memberships')
          .insert(staffData)
          .select('id, email, role, status, created_at')
          .single();
      if (memberError) throw memberError;
      const { error: auditError } = await context.database.from('merchant_application_events').insert({
        application_id: application.id,
        event_type: 'staff_member_added',
        actor: context.actor,
        details: { membership_id: member.id, email, role: staffRole }
      });
      if (auditError) {
        console.error('[MerchantStaff] Staff row was added but audit event failed:', auditError);
        return NextResponse.json({ error: 'Staff access was added, but its audit event could not be recorded. Contact support before retrying.' }, { status: 503 });
      }
      return NextResponse.json({ member: { ...member, pinConfigured: false } }, { status: 201 });
    }

    const membershipId = typeof body.membershipId === 'string' ? body.membershipId : '';
    if (!/^[0-9a-f-]{36}$/i.test(membershipId)) {
      return NextResponse.json({ error: 'Choose a valid staff membership.' }, { status: 400 });
    }
    if (body.action === 'set-role') {
      if (body.role !== 'manager' && body.role !== 'cashier') {
        return NextResponse.json({ error: 'Choose manager or cashier.' }, { status: 400 });
      }
      const { data: member, error: updateError } = await context.database
        .from('merchant_staff_memberships')
        .update({ role: body.role, updated_at: new Date().toISOString() })
        .eq('application_id', application.id)
        .eq('id', membershipId)
        .neq('role', 'owner')
        .select('id, email, role, status')
        .maybeSingle();
      if (updateError) throw updateError;
      if (!member) return NextResponse.json({ error: 'That staff member could not be updated.' }, { status: 404 });
      const { error: auditError } = await context.database.from('merchant_application_events').insert({
        application_id: application.id,
        event_type: 'staff_role_changed',
        actor: context.actor,
        details: { membership_id: member.id, email: member.email, role: member.role }
      });
      if (auditError) {
        console.error('[MerchantStaff] Role was changed but audit event failed:', auditError);
        return NextResponse.json({ error: 'The role was changed, but its audit event could not be recorded. Contact support before retrying.' }, { status: 503 });
      }
      return NextResponse.json({ member });
    }
    if (body.action === 'revoke') {
      const { data: member, error: updateError } = await context.database
        .from('merchant_staff_memberships')
        .update({ status: 'revoked', updated_at: new Date().toISOString() })
        .eq('application_id', application.id)
        .eq('id', membershipId)
        .neq('role', 'owner')
        .select('id, email, role, status')
        .maybeSingle();
      if (updateError) throw updateError;
      if (!member) return NextResponse.json({ error: 'That staff member could not be revoked.' }, { status: 404 });
      const { error: auditError } = await context.database.from('merchant_application_events').insert({
        application_id: application.id,
        event_type: 'staff_access_revoked',
        actor: context.actor,
        details: { membership_id: member.id, email: member.email }
      });
      if (auditError) {
        console.error('[MerchantStaff] Membership was revoked but audit event failed:', auditError);
        return NextResponse.json({ error: 'Staff access was revoked, but its audit event could not be recorded. Contact support before retrying.' }, { status: 503 });
      }
      return NextResponse.json({ member });
    }
    return NextResponse.json({ error: 'Choose a supported staff operation.' }, { status: 400 });
  } catch (error) {
    console.error('[MerchantStaff] Staff operation failed:', error);
    return NextResponse.json({
      error: migrationUnavailable(error)
        ? 'Merchant staff roles are not installed. Apply supabase/MERCHANT_STAFF_ROLES_MIGRATION.sql.'
        : 'The staff update could not be completed. Refresh and try again.'
    }, { status: 503 });
  }
}
