import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { isSameOriginRequest } from '@/lib/adminAccess.server';
import { getMerchantPlanAccess } from '@/lib/merchantPlanAccess.server';

export const dynamic = 'force-dynamic';

function getConfiguration() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const publicKey = (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )?.trim();
  return url && serviceKey && publicKey ? { url, serviceKey, publicKey } : null;
}

async function getAccount(request: Request) {
  const configuration = getConfiguration();
  if (!configuration) return { response: NextResponse.json({ error: 'Merchant operations are not configured.' }, { status: 503 }) };
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return { response: NextResponse.json({ error: 'Sign in to manage merchant operations.' }, { status: 401 }) };
  const auth = createClient(configuration.url, configuration.publicKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  const { data, error } = await auth.auth.getUser(token);
  if (error || !data.user?.email || !(data.user.email_confirmed_at || data.user.confirmed_at)) {
    return { response: NextResponse.json({ error: 'A verified merchant account is required.' }, { status: 401 }) };
  }
  const database = createClient(configuration.url, configuration.serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  return { database, user: data.user, email: data.user.email.trim().toLowerCase() };
}

function migrationResponse(error: { code?: string; message?: string }) {
  console.error('[MerchantOperations] Merchant operations request failed:', error);
  const missing = /merchant_staff_shifts|merchant_container_movements|merchant_staff_tasks|schema cache|does not exist/i.test(error.message || '');
  return NextResponse.json({
    error: missing
      ? 'Staff schedules and returnable-container tracking are not installed. Apply supabase/MERCHANT_OPERATIONS_TOOLKIT_MIGRATION.sql and supabase/MERCHANT_STAFF_TASKS_MIGRATION.sql.'
      : 'Merchant operational records could not be loaded.'
  }, { status: 503 });
}

async function getLocation(account: { database: SupabaseClient; email: string }, applicationId: string) {
  return account.database.from('merchant_applications')
    .select('id')
    .eq('id', applicationId)
    .eq('email', account.email)
    .eq('status', 'approved')
    .maybeSingle();
}

export async function GET(request: Request) {
  const account = await getAccount(request);
  if ('response' in account) return account.response;
  const { data: locations, error: locationsError } = await account.database
    .from('merchant_applications')
    .select('id,business_name,trading_name')
    .eq('email', account.email)
    .eq('status', 'approved')
    .order('business_name');
  if (locationsError) return migrationResponse(locationsError);

  const planResults = await Promise.all((locations || []).map(async location => {
    try {
      return { location, access: await getMerchantPlanAccess(account.database, location.id), error: null };
    } catch (error) {
      return { location, access: null, error };
    }
  }));
  const planFailure = planResults.find(result => result.error);
  if (planFailure?.error) {
    return migrationResponse(planFailure.error instanceof Error
      ? { message: planFailure.error.message }
      : { message: 'Plan access could not be verified.' });
  }
  const entitledLocations = planResults
    .filter(result => result.access?.features.operationsToolkit)
    .map(result => result.location);
  const ids = entitledLocations.map(location => location.id);
  if (!ids.length && locations?.length) {
    return NextResponse.json({ error: 'Merchant operations tools require an active Growth or Multi-location subscription. Review plans at /merchant/billing.' }, { status: 403 });
  }
  if (!ids.length) return NextResponse.json({ locations: [], shifts: [], containers: [] }, {
    headers: { 'Cache-Control': 'private, no-store, max-age=0' }
  });

  const [shiftsResult, containersResult, tasksResult] = await Promise.all([
    account.database.from('merchant_staff_shifts')
      .select('id,application_id,staff_name,staff_email,role_title,starts_at,ends_at,note,created_at')
      .in('application_id', ids)
      .order('starts_at', { ascending: true })
      .limit(1000),
    account.database.from('merchant_container_movements')
      .select('id,application_id,container_type,movement_type,quantity,counterparty,deposit_per_unit_ksh,reference,occurred_on,created_at')
      .in('application_id', ids)
      .order('occurred_on', { ascending: false })
      .limit(1000),
    account.database.from('merchant_staff_tasks')
      .select('id,application_id,title,task_group,assigned_to,due_on,is_complete,completed_at,created_at')
      .in('application_id', ids)
      .order('created_at', { ascending: false })
      .limit(1000)
  ]);
  if (shiftsResult.error || containersResult.error || tasksResult.error) {
    return migrationResponse(shiftsResult.error || containersResult.error || tasksResult.error!);
  }
  return NextResponse.json({
    locations: entitledLocations,
    shifts: shiftsResult.data || [],
    containers: containersResult.data || [],
    tasks: tasksResult.data || []
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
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
    return NextResponse.json({ error: 'Send a valid merchant operations record.' }, { status: 400 });
  }

  const applicationId = typeof body.applicationId === 'string' ? body.applicationId : '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(applicationId)) {
    return NextResponse.json({ error: 'Choose a valid business location.' }, { status: 400 });
  }
  const { data: location, error: locationError } = await getLocation(account, applicationId);
  if (locationError) return migrationResponse(locationError);
  if (!location) return NextResponse.json({ error: 'That approved business location is not linked to your account.' }, { status: 403 });
  let planAccess;
  try {
    planAccess = await getMerchantPlanAccess(account.database, applicationId);
  } catch (error) {
    return migrationResponse(error instanceof Error ? { message: error.message } : { message: 'Plan access could not be verified.' });
  }
  if (!planAccess.features.operationsToolkit) {
    return NextResponse.json({ error: 'Merchant operations tools require an active Growth or Multi-location subscription. Review plans at /merchant/billing.' }, { status: 403 });
  }
  if (['create-task', 'complete-task'].includes(String(body.action)) && !planAccess.features.staffTaskLists) {
    return NextResponse.json({ error: 'Staff task checklists require an active Growth or Multi-location subscription. Review plans at /merchant/billing.' }, { status: 403 });
  }

  if (body.action === 'create-task') {
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const taskGroup = typeof body.taskGroup === 'string' ? body.taskGroup : '';
    const assignedTo = typeof body.assignedTo === 'string' ? body.assignedTo.trim() : '';
    const dueOn = typeof body.dueOn === 'string' ? body.dueOn : '';
    const validDueDate = !dueOn || (/^\d{4}-\d{2}-\d{2}$/.test(dueOn)
      && !Number.isNaN(Date.parse(`${dueOn}T00:00:00.000Z`))
      && new Date(`${dueOn}T00:00:00.000Z`).toISOString().slice(0, 10) === dueOn);
    if (title.length < 2 || title.length > 160
      || !['opening', 'closing', 'shift_handover', 'other'].includes(taskGroup)
      || assignedTo.length > 120 || !validDueDate) {
      return NextResponse.json({ error: 'Check the task title, category, optional assignee, and due date.' }, { status: 400 });
    }
    const { data, error } = await account.database.from('merchant_staff_tasks')
      .insert({
        application_id: applicationId,
        title,
        task_group: taskGroup,
        assigned_to: assignedTo || null,
        due_on: dueOn || null,
        created_by: account.user.id
      })
      .select('id,application_id,title,task_group,assigned_to,due_on,is_complete,completed_at,created_at')
      .single();
    if (error) return migrationResponse(error);
    return NextResponse.json({ task: data }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  }

  if (body.action === 'complete-task'
    && typeof body.taskId === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.taskId)) {
    const { data, error } = await account.database.from('merchant_staff_tasks')
      .update({
        is_complete: true,
        completed_at: new Date().toISOString(),
        completed_by: account.user.id
      })
      .eq('id', body.taskId)
      .eq('application_id', applicationId)
      .eq('is_complete', false)
      .select('id')
      .maybeSingle();
    if (error) return migrationResponse(error);
    if (!data) return NextResponse.json({ error: 'This task is already complete or does not belong to this business location.' }, { status: 409 });
    return NextResponse.json({ completed: true }, { headers: { 'Cache-Control': 'no-store' } });
  }

  if (body.action === 'create-shift') {
    const staffName = typeof body.staffName === 'string' ? body.staffName.trim() : '';
    const staffEmail = typeof body.staffEmail === 'string' ? body.staffEmail.trim().toLowerCase() : '';
    const roleTitle = typeof body.roleTitle === 'string' ? body.roleTitle.trim() : '';
    const startsAt = typeof body.startsAt === 'string' ? Date.parse(body.startsAt) : Number.NaN;
    const endsAt = typeof body.endsAt === 'string' ? Date.parse(body.endsAt) : Number.NaN;
    const note = typeof body.note === 'string' ? body.note.trim() : '';
    if (!staffName || staffName.length > 120
      || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(staffEmail) || staffEmail.length > 254
      || !roleTitle || roleTitle.length > 80
      || !Number.isFinite(startsAt) || !Number.isFinite(endsAt) || endsAt <= startsAt
      || endsAt - startsAt > 18 * 60 * 60 * 1000
      || note.length > 240) {
      return NextResponse.json({ error: 'Enter a staff name, valid email, role and shift lasting no more than 18 hours.' }, { status: 400 });
    }
    const startsIso = new Date(startsAt).toISOString();
    const endsIso = new Date(endsAt).toISOString();
    const { data: overlap, error: overlapError } = await account.database.from('merchant_staff_shifts')
      .select('id')
      .eq('application_id', applicationId)
      .eq('staff_email', staffEmail)
      .lt('starts_at', endsIso)
      .gt('ends_at', startsIso)
      .limit(1);
    if (overlapError) return migrationResponse(overlapError);
    if (overlap?.length) return NextResponse.json({ error: 'This staff member already has a shift during that time.' }, { status: 409 });

    const { data, error } = await account.database.from('merchant_staff_shifts')
      .insert({
        application_id: applicationId,
        staff_name: staffName,
        staff_email: staffEmail,
        role_title: roleTitle,
        starts_at: startsIso,
        ends_at: endsIso,
        note: note || null,
        created_by: account.user.id
      })
      .select('id,application_id,staff_name,staff_email,role_title,starts_at,ends_at,note,created_at')
      .single();
    if (error) return migrationResponse(error);
    return NextResponse.json({ shift: data }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  }

  if (body.action === 'create-container-movement') {
    const containerType = typeof body.containerType === 'string' ? body.containerType : '';
    const movementType = typeof body.movementType === 'string' ? body.movementType : '';
    const quantity = Number(body.quantity);
    const counterparty = typeof body.counterparty === 'string' ? body.counterparty.trim() : '';
    const depositPerUnitKsh = Number(body.depositPerUnitKsh);
    const occurredOn = typeof body.occurredOn === 'string' ? body.occurredOn : '';
    const reference = typeof body.reference === 'string' ? body.reference.trim() : '';
    const validDate = /^\d{4}-\d{2}-\d{2}$/.test(occurredOn)
      && !Number.isNaN(Date.parse(`${occurredOn}T00:00:00.000Z`))
      && new Date(`${occurredOn}T00:00:00.000Z`).toISOString().slice(0, 10) === occurredOn;
    if (!['crate', 'bottle', 'keg', 'other'].includes(containerType)
      || !['issued', 'returned', 'damaged', 'written_off'].includes(movementType)
      || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100000
      || !counterparty || counterparty.length > 160
      || !Number.isFinite(depositPerUnitKsh) || depositPerUnitKsh < 0 || depositPerUnitKsh > 1000000
      || !validDate || reference.length > 120) {
      return NextResponse.json({ error: 'Check the container type, movement, quantity, counterparty, deposit and date.' }, { status: 400 });
    }
    const { data, error } = await account.database.from('merchant_container_movements')
      .insert({
        application_id: applicationId,
        container_type: containerType,
        movement_type: movementType,
        quantity,
        counterparty,
        deposit_per_unit_ksh: Math.round(depositPerUnitKsh * 100) / 100,
        reference: reference || null,
        occurred_on: occurredOn,
        created_by: account.user.id
      })
      .select('id,application_id,container_type,movement_type,quantity,counterparty,deposit_per_unit_ksh,reference,occurred_on,created_at')
      .single();
    if (error) return migrationResponse(error);
    return NextResponse.json({ movement: data }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  }

  return NextResponse.json({ error: 'Choose a supported operations action.' }, { status: 400 });
}
