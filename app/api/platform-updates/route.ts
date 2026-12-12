import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { getAdminSession, hasAdminPermission, isSameOriginRequest } from '@/lib/adminAccess.server';
import { canViewCustomerOffer, visibleUpdateAudiences } from '@/lib/platformUpdates.mjs';
import { verifyRiderSession } from '@/lib/riderSession.server';
import { createServerSupabaseClient } from '@/lib/serverSupabase';

export const dynamic = 'force-dynamic';

type Audience = 'all' | 'customer' | 'merchant' | 'rider';

function isUuid(value: unknown): value is string {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function missingMigration(error: { code?: string; message?: string }) {
  return error.code === '42P01' || error.code === 'PGRST205'
    || /target_audience|content_type|action_url|updated_at|updated_by|customer_announcements|user_consent|schema cache/i.test(error.message || '');
}

function migrationResponse() {
  return NextResponse.json({
    error: 'Audience-targeted updates are not installed. Apply supabase/PLATFORM_UPDATES_MIGRATION.sql after supabase/CUSTOMER_MESSAGING_MIGRATION.sql.'
  }, { status: 503 });
}

async function getAudience(request: Request, database: NonNullable<ReturnType<typeof createServerSupabaseClient>>) {
  const adminSession = await getAdminSession();
  if (adminSession && hasAdminPermission(adminSession, 'can_manage_marketing')) {
    return { audience: null, isAdmin: true, userId: null };
  }

  const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1] || '';
  const riderSession = token ? verifyRiderSession(token) : null;
  if (riderSession) {
    const { data: rider, error } = await database.from('rider_status')
      .select('verification_status')
      .eq('rider_phone', riderSession.phone)
      .maybeSingle();
    if (error) {
      console.error('[PlatformUpdates] Could not verify rider audience:', error);
      return { error: NextResponse.json({ error: 'Rider access could not be verified.' }, { status: 503 }) };
    }
    if (rider?.verification_status !== 'Verified') {
      return { error: NextResponse.json({ error: 'A verified rider session is required.' }, { status: 401 }) };
    }
    return { audience: 'rider' as Audience, isAdmin: false, userId: null };
  }

  if (token) {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
    const anonKey = (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
      || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)?.trim();
    if (!url || !anonKey) {
      return { error: NextResponse.json({ error: 'Account verification is not configured.' }, { status: 503 }) };
    }
    const auth = createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const { data, error } = await auth.auth.getUser(token);
    if (!error && data.user?.email && (data.user.email_confirmed_at || data.user.confirmed_at)) {
      const { data: merchant, error: merchantError } = await database.from('merchant_applications')
        .select('id')
        .eq('status', 'approved')
        .eq('email', data.user.email.toLowerCase())
        .limit(1)
        .maybeSingle();
      if (merchantError) {
        console.error('[PlatformUpdates] Could not verify merchant audience:', merchantError);
        return { error: NextResponse.json({ error: 'Merchant access could not be verified.' }, { status: 503 }) };
      }
      if (merchant) return { audience: 'merchant' as Audience, isAdmin: false, userId: data.user.id };

      const { data: membership, error: membershipError } = await database
        .from('merchant_staff_memberships')
        .select('id,merchant_applications!inner(status)')
        .eq('user_id', data.user.id)
        .eq('status', 'active')
        .eq('merchant_applications.status', 'approved')
        .limit(1)
        .maybeSingle();
      if (membershipError && !/merchant_staff_memberships|schema cache|does not exist/i.test(membershipError.message)) {
        console.error('[PlatformUpdates] Could not verify merchant staff audience:', membershipError);
        return { error: NextResponse.json({ error: 'Merchant staff access could not be verified.' }, { status: 503 }) };
      }
      return {
        audience: membership ? 'merchant' as Audience : 'customer' as Audience,
        isAdmin: false,
        userId: data.user.id
      };
    }
    return { error: NextResponse.json({ error: 'Sign in again to view role-specific updates.' }, { status: 401 }) };
  }
  return { audience: 'customer' as Audience, isAdmin: false, userId: null };
}

export async function GET(request: Request) {
  const database = createServerSupabaseClient();
  if (!database) return NextResponse.json({ error: 'Updates are not configured on this server.' }, { status: 503 });
  const context = await getAudience(request, database);
  if ('error' in context) return context.error;

  let query = database.from('customer_announcements')
    .select('id,title,message,target_audience,content_type,action_url,is_active,starts_at,ends_at,created_by,created_at,updated_by,updated_at')
    .order('created_at', { ascending: false });
  if (!context.isAdmin) {
    const audience = context.audience;
    if (audience === null || audience === 'all') {
      return NextResponse.json({ error: 'Update audience could not be verified.' }, { status: 500 });
    }
    const now = new Date().toISOString();
    query = query
      .eq('is_active', true)
      .lte('starts_at', now)
      .or(`ends_at.is.null,ends_at.gt.${now}`)
      .in('target_audience', visibleUpdateAudiences(audience))
      .limit(100);
  }
  const updates: Array<{
    id: string;
    title: string;
    message: string;
    target_audience: Audience;
    content_type: 'update' | 'offer' | 'feature';
    action_url: string | null;
    is_active: boolean;
    starts_at: string;
    ends_at: string | null;
    created_by: string | null;
    created_at: string;
    updated_by: string | null;
    updated_at: string;
  }> = [];
  if (context.isAdmin) {
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await query.range(offset, offset + 499);
      if (error) {
        console.error('[PlatformUpdates] Could not load updates:', error);
        if (missingMigration(error)) return migrationResponse();
        return NextResponse.json({ error: 'Updates could not be loaded.' }, { status: 503 });
      }
      updates.push(...(data || []));
      if (!data || data.length < 500) break;
    }
  } else {
    const { data, error } = await query;
    if (error) {
      console.error('[PlatformUpdates] Could not load updates:', error);
      if (missingMigration(error)) return migrationResponse();
      return NextResponse.json({ error: 'Updates could not be loaded.' }, { status: 503 });
    }
    updates.push(...(data || []));
  }
  if (!context.isAdmin && context.audience === 'customer') {
    let canViewOffers = false;
    if (context.userId) {
      const { data: consent, error: consentError } = await database.from('user_consent')
        .select('marketing,in_app_marketing')
        .eq('user_id', context.userId)
        .maybeSingle();
      if (consentError) {
        console.error('[PlatformUpdates] Could not verify customer offer consent:', consentError);
        if (missingMigration(consentError)) {
          return NextResponse.json({
            error: 'Customer offer consent is not installed. Apply supabase/CRM_CONSENT_MESSAGING_MIGRATION.sql.'
          }, { status: 503 });
        }
        return NextResponse.json({ error: 'Customer offer consent could not be verified.' }, { status: 503 });
      }
      canViewOffers = canViewCustomerOffer(consent);
    }
    if (!canViewOffers) {
      for (let index = updates.length - 1; index >= 0; index -= 1) {
        if (updates[index].content_type === 'offer') updates.splice(index, 1);
      }
    }
  }
  return NextResponse.json({ updates, audience: context.isAdmin ? 'admin' : context.audience }, {
    headers: { 'Cache-Control': 'private, no-store, max-age=0' }
  });
}

export async function POST(request: Request) {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Admin access is required.' }, { status: 401 });
  if (!hasAdminPermission(session, 'can_manage_marketing')) {
    return NextResponse.json({ error: 'Marketing permission is required to publish updates.' }, { status: 403 });
  }
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  }
  const database = createServerSupabaseClient();
  if (!database) return NextResponse.json({ error: 'Updates are not configured on this server.' }, { status: 503 });

  let parsedBody: unknown;
  try {
    parsedBody = await request.json() as unknown;
  } catch {
    return NextResponse.json({ error: 'Enter valid update details.' }, { status: 400 });
  }
  if (!parsedBody || typeof parsedBody !== 'object' || Array.isArray(parsedBody)) {
    return NextResponse.json({ error: 'Enter valid update details.' }, { status: 400 });
  }
  const body = parsedBody as Record<string, unknown>;
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  const audience = body.targetAudience;
  const contentType = body.contentType;
  const actionUrl = typeof body.actionUrl === 'string' ? body.actionUrl.trim() : '';
  if (title.length < 3 || title.length > 160
      || message.length < 5 || message.length > 5000
      || !['all', 'customer', 'merchant', 'rider'].includes(String(audience))
      || !['update', 'offer', 'feature'].includes(String(contentType))
      || (actionUrl && (actionUrl.length > 300 || !/^\/(?!\/)/.test(actionUrl)))) {
    return NextResponse.json({ error: 'Check the title, message, audience, type, and optional in-app link.' }, { status: 400 });
  }

  const startsAt = typeof body.startsAt === 'string' && body.startsAt
    ? new Date(body.startsAt)
    : new Date();
  const endsAt = typeof body.endsAt === 'string' && body.endsAt ? new Date(body.endsAt) : null;
  if (!Number.isFinite(startsAt.getTime()) || (endsAt && (!Number.isFinite(endsAt.getTime()) || endsAt <= startsAt))) {
    return NextResponse.json({ error: 'Choose a valid start and end time.' }, { status: 400 });
  }
  const { data, error } = await database.from('customer_announcements').insert({
    title,
    message,
    target_audience: audience,
    content_type: contentType,
    action_url: actionUrl || null,
    starts_at: startsAt.toISOString(),
    ends_at: endsAt?.toISOString() || null,
    is_active: true,
    created_by: session.email || session.role
  }).select('id,title,message,target_audience,content_type,action_url,is_active,starts_at,ends_at,created_by,created_at,updated_by,updated_at')
    .single();
  if (error) {
    console.error('[PlatformUpdates] Could not publish update:', error);
    if (missingMigration(error)) return migrationResponse();
    return NextResponse.json({ error: 'Update could not be published.' }, { status: 503 });
  }
  return NextResponse.json({ update: data }, { status: 201 });
}

export async function PATCH(request: Request) {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: 'Admin access is required.' }, { status: 401 });
  if (!hasAdminPermission(session, 'can_manage_marketing')) {
    return NextResponse.json({ error: 'Marketing permission is required to change updates.' }, { status: 403 });
  }
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 });
  }
  let parsedBody: unknown;
  try {
    parsedBody = await request.json() as unknown;
  } catch {
    return NextResponse.json({ error: 'Choose an update to change.' }, { status: 400 });
  }
  if (!parsedBody || typeof parsedBody !== 'object' || Array.isArray(parsedBody)) {
    return NextResponse.json({ error: 'Choose an update to change.' }, { status: 400 });
  }
  const body = parsedBody as Record<string, unknown>;
  if (!isUuid(body.id) || typeof body.isActive !== 'boolean') {
    return NextResponse.json({ error: 'Choose a valid update and active state.' }, { status: 400 });
  }
  const database = createServerSupabaseClient();
  if (!database) return NextResponse.json({ error: 'Updates are not configured on this server.' }, { status: 503 });
  const { data, error } = await database.from('customer_announcements')
    .update({
      is_active: body.isActive,
      updated_by: session.email || session.role,
      updated_at: new Date().toISOString()
    })
    .eq('id', body.id)
    .select('id,is_active,updated_by,updated_at')
    .maybeSingle();
  if (error) {
    console.error('[PlatformUpdates] Could not update publication state:', error);
    if (missingMigration(error)) return migrationResponse();
    return NextResponse.json({ error: 'Update could not be changed.' }, { status: 503 });
  }
  if (!data) return NextResponse.json({ error: 'Update was not found.' }, { status: 404 });
  return NextResponse.json({ update: data });
}
