import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { verifySessionCookie } from '@/lib/adminAuth';
import { canAccessRoute, getAdminLandingPath } from '@/lib/engines/identityEngine';
import { isPublicSiteLocked, parsePublicLaunchGate } from '@/lib/publicLaunchGate';

const launchGateExemptPaths = [
  '/tickets/confirmation',
  '/merchant/onboarding',
  '/merchant/documents',
  '/api/merchant-applications',
  '/api/merchant-onboarding-invite',
  '/rider',
  '/api/rider',
  '/api/mpesa/rider-delivery-callback',
  '/launch-countdown',
  '/api/settings',
  '/api/ticketing/wallet',
  '/api/ticketing/email',
  '/api/ticketing/message',
  '/api/ticketing/theme',
  '/api/payhero/ticketing',
  '/api/paystack/webhook',
  '/api/webhooks',
  '/api/health',
  '/api/ready',
  '/api/public-launch-gate',
  '/auth/reset-password',
  '/api/cron/payment-reconciliation',
  '/api/admin'
];

const retiredApiPaths = [
  '/api/games',
  '/api/admin/game-night',
  '/api/admin/ticketing',
  '/api/admin/spin-the-bottle-prompts',
  '/api/spin-campaign',
  '/api/ticketing/checkout',
  '/api/ticketing/promotions/validate',
  '/api/ticketing/scanner'
];

const retiredPageRedirects = [
  { path: '/games', destination: '/shop' },
  { path: '/card-games', destination: '/shop' },
  { path: '/tickets', destination: '/shop', except: '/tickets/confirmation' },
  { path: '/scanner', destination: '/lord' },
  { path: '/admin/ticketing', destination: '/lord' },
  { path: '/lord/ticketing', destination: '/lord' },
  { path: '/admin/spin-campaign', destination: '/lord/marketing' },
  { path: '/lord/spin-campaign', destination: '/lord/marketing' },
  { path: '/lord/spin-game-prompts', destination: '/lord/marketing' },
  { path: '/lord/growth/game-analytics', destination: '/lord/analytics' }
];

function matchesPath(pathname: string, path: string) {
  return pathname === path || pathname.startsWith(`${path}/`);
}

function isLaunchGateExemptPath(pathname: string) {
  return launchGateExemptPaths.some(path => matchesPath(pathname, path))
    || pathname === '/lord'
    || pathname.startsWith('/lord/')
    || pathname === '/admin'
    || pathname.startsWith('/admin/')
    || pathname === '/supplier'
    || pathname.startsWith('/supplier/');
}

function isPublicAssetPath(pathname: string) {
  return pathname === '/robots.txt'
    || pathname === '/llms.txt'
    || pathname === '/sitemap.xml'
    || /\.(?:avif|gif|jpe?g|png|svg|webp|ico|woff2?|ttf|otf|eot)$/i.test(pathname);
}

async function readPublicLaunchGate() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceRoleKey) {
    return { active: process.env.PUBLIC_TICKETING_ONLY?.trim().toLowerCase() === 'true', releaseAt: null };
  }

  const endpoint = new URL('/rest/v1/settings', url);
  endpoint.searchParams.set('key', 'eq.public_launch_gate');
  endpoint.searchParams.set('select', 'value');
  endpoint.searchParams.set('is_published', 'eq.true');
  const response = await fetch(endpoint, {
    headers: {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`
    },
    cache: 'no-store',
    signal: AbortSignal.timeout(2500)
  });
  if (!response.ok) throw new Error(`Launch gate lookup failed (${response.status}).`);
  const rows: unknown = await response.json();
  if (!Array.isArray(rows) || rows.length === 0) {
    return { active: process.env.PUBLIC_TICKETING_ONLY?.trim().toLowerCase() === 'true', releaseAt: null };
  }
  const value = typeof rows[0] === 'object' && rows[0] !== null
    ? (rows[0] as { value?: unknown }).value
    : null;
  const gate = parsePublicLaunchGate(value);
  if (!gate) throw new Error('The stored public-site launch setting is invalid.');
  return gate;
}

type VerifiedAdminSession = NonNullable<Awaited<ReturnType<typeof verifySessionCookie>>>;

const fullAdminPermissionKeys = [
  'can_view_revenue',
  'can_manage_inventory',
  'can_manage_orders',
  'can_delete_items',
  'can_execute_payouts',
  'can_view_audit_logs',
  'can_manage_settings',
  'can_manage_staff',
  'can_view_sensitive_data',
  'can_view_sensitive_rider_data',
  'can_manage_communications',
  'can_manage_customer_care',
  'can_manage_broadcast',
  'can_manage_marketing',
  'can_manage_affiliates',
  'can_manage_blog',
  'can_manage_media',
  'can_manage_kitchen'
] as const;

async function getLiveStaffSession(session: VerifiedAdminSession): Promise<VerifiedAdminSession | null> {
  if (session.role === 'owner' || session.role === 'supplier') return session;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceRoleKey) {
    throw new Error('Staff access verification is not configured on the server.');
  }
  if (!session.staff_id && !session.email) return null;

  const endpoint = new URL('/rest/v1/staff', url);
  endpoint.searchParams.set(
    'select',
    'id,role,access_suspended,session_version,can_view_revenue,can_manage_inventory,can_manage_orders,can_execute_payouts,can_view_audit_logs,can_manage_settings,can_manage_staff,can_view_sensitive_data,can_manage_communications,can_manage_marketing,can_manage_kitchen'
  );
  endpoint.searchParams.set(
    session.staff_id ? 'id' : 'email',
    `eq.${session.staff_id || session.email}`
  );
  const response = await fetch(endpoint, {
    headers: {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`
    },
    cache: 'no-store',
    signal: AbortSignal.timeout(2500)
  });
  if (!response.ok) {
    throw new Error(`Staff access verification failed (${response.status}); apply supabase/STAFF_ACCESS_ACTIVITY_MIGRATION.sql.`);
  }
  const rows: unknown = await response.json();
  if (!Array.isArray(rows) || rows.length !== 1 || typeof rows[0] !== 'object' || rows[0] === null) {
    return null;
  }
  const member = rows[0] as Record<string, unknown> & {
    access_suspended?: unknown;
    session_version?: unknown;
    role?: unknown;
  };
  if (typeof member.access_suspended !== 'boolean' || typeof member.session_version !== 'number') {
    throw new Error('Staff access fields are missing; apply supabase/STAFF_ACCESS_ACTIVITY_MIGRATION.sql.');
  }
  if (member.access_suspended || member.session_version !== (session.session_version ?? 0)) return null;

  const role = typeof member.role === 'string' ? member.role.trim().toLowerCase() : session.role;
  const isFullAdmin = role === 'admin' || role === 'super_admin';
  const communications = member.can_manage_communications === true;
  const marketing = member.can_manage_marketing === true;
  const permissions: Record<string, boolean | string[]> = {
    ...session.permissions,
    can_view_revenue: member.can_view_revenue === true,
    can_manage_inventory: member.can_manage_inventory === true,
    can_manage_orders: member.can_manage_orders === true,
    can_delete_items: false,
    can_execute_payouts: member.can_execute_payouts === true,
    can_view_audit_logs: member.can_view_audit_logs === true,
    can_manage_settings: member.can_manage_settings === true,
    can_manage_staff: member.can_manage_staff === true,
    can_view_sensitive_data: member.can_view_sensitive_data === true,
    can_view_sensitive_rider_data: member.can_view_sensitive_data === true,
    can_manage_communications: communications,
    can_manage_customer_care: communications,
    can_manage_broadcast: communications,
    can_manage_marketing: marketing,
    can_manage_affiliates: marketing,
    can_manage_blog: marketing,
    can_manage_media: marketing,
    can_manage_kitchen: member.can_manage_kitchen === true,
    is_administrator: isFullAdmin
  };
  if (isFullAdmin) {
    for (const key of fullAdminPermissionKeys) permissions[key] = true;
    permissions.is_administrator = true;
  }

  return {
    ...session,
    role: isFullAdmin ? 'admin' : role,
    permissions,
    staff_id: typeof member.id === 'string' ? member.id : session.staff_id,
    session_version: member.session_version
  };
}

function getAdminApiPermission(pathname: string) {
  const rules: [string, string][] = [
    ['/api/admin/staff', 'can_manage_staff'],
    ['/api/admin/products', 'can_manage_inventory'],
    ['/api/admin/product-image', 'can_manage_inventory'],
    ['/api/admin/food-addons', 'can_manage_inventory'],
    ['/api/admin/food-image', 'can_manage_inventory'],
    ['/api/admin/kitchen', 'can_manage_kitchen']
  ];
  return rules.find(([path]) => matchesPath(pathname, path))?.[1];
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (request.nextUrl.hostname === 'onlinebar.co.ke') {
    const canonicalUrl = request.nextUrl.clone();
    canonicalUrl.hostname = 'www.onlinebar.co.ke';
    canonicalUrl.protocol = 'https:';
    canonicalUrl.port = '';
    return NextResponse.redirect(canonicalUrl, 308);
  }

  if (retiredApiPaths.some(path => matchesPath(pathname, path))) {
    return NextResponse.json(
      { error: 'This feature is no longer available.' },
      { status: 410, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const retiredPage = retiredPageRedirects.find(({ path, except }) =>
    matchesPath(pathname, path) && pathname !== except
  );
  if (retiredPage) {
    return NextResponse.redirect(new URL(retiredPage.destination, request.url), 307);
  }

  if (pathname === '/admin' || pathname.startsWith('/admin/')) {
    const destination = request.nextUrl.clone();
    destination.pathname = `/lord${pathname.slice('/admin'.length)}`;
    return NextResponse.redirect(destination, 308);
  }

  if (!isLaunchGateExemptPath(pathname) && !isPublicAssetPath(pathname)) {
    let locked = false;
    try {
      locked = isPublicSiteLocked(await readPublicLaunchGate());
    } catch (error) {
      console.error('[PublicLaunchGate] Could not verify public-site availability:', error);
      locked = true;
    }
    if (locked) {
      if (pathname === '/api' || pathname.startsWith('/api/')) {
        return NextResponse.json(
          { error: 'The public site is temporarily unavailable before its scheduled launch.' },
          { status: 503, headers: { 'Cache-Control': 'no-store' } }
        );
      }
      const countdownPage = request.nextUrl.clone();
      countdownPage.pathname = '/launch-countdown';
      countdownPage.search = '';
      return NextResponse.redirect(countdownPage, 307);
    }
  }

  // 1. Protected Paths
  const isAdminPath = pathname.startsWith('/lord') && pathname !== '/lord/login';
  const isSupplierPath = pathname.startsWith('/supplier');

  if (pathname.startsWith('/api/admin/')
      && pathname !== '/api/admin/login'
      && pathname !== '/api/admin/logout') {
    try {
      const verifiedSession = await verifySessionCookie(request.cookies.get('admin_session')?.value);
      if (verifiedSession) {
        const sessionData = await getLiveStaffSession(verifiedSession);
        if (!sessionData) {
          return NextResponse.json(
            { error: 'Staff access has been suspended or all sessions were revoked. Sign in again to continue.' },
            { status: 401, headers: { 'Cache-Control': 'no-store' } }
          );
        }
        const requiredPermission = getAdminApiPermission(pathname);
        if (requiredPermission
            && sessionData.role !== 'owner'
            && sessionData.role !== 'admin'
            && sessionData.permissions[requiredPermission] !== true) {
          return NextResponse.json(
            { error: 'You do not have permission to access this admin resource.' },
            { status: 403, headers: { 'Cache-Control': 'no-store' } }
          );
        }
      }
    } catch (error) {
      console.error('[StaffAccess] Could not verify staff access:', error);
      return NextResponse.json(
        { error: error instanceof Error ? error.message : 'Staff access verification is temporarily unavailable.' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } }
      );
    }
  }

  if ((isAdminPath || isSupplierPath) && !pathname.includes('.')) {
    try {
      const sessionCookie = request.cookies.get('admin_session')?.value;
      const sessionData = await verifySessionCookie(sessionCookie);

      if (!sessionData) {
        return NextResponse.redirect(new URL('/lord/login', request.url));
      }
      if (isAdminPath) {
        let liveSession: VerifiedAdminSession | null;
        try {
          liveSession = await getLiveStaffSession(sessionData);
        } catch (error) {
          console.error('[StaffAccess] Could not verify protected admin page access:', error);
          return new NextResponse(
            error instanceof Error ? error.message : 'Staff access verification is temporarily unavailable.',
            { status: 503, headers: { 'Cache-Control': 'no-store' } }
          );
        }
        if (!liveSession) {
          const loginUrl = new URL('/lord/login?reason=access-revoked', request.url);
          const response = NextResponse.redirect(loginUrl);
          response.cookies.set('admin_session', '', {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'lax',
            path: '/',
            maxAge: 0
          });
          return response;
        }
        Object.assign(sessionData, liveSession);
      }

      // 2. Role-Based Routing & Route Access Logic
      if (isAdminPath) {
          if (sessionData.role === 'supplier') {
            return NextResponse.redirect(new URL('/supplier', request.url));
          }

          // Enhanced RBAC Check
          if (!canAccessRoute(sessionData.role, pathname, sessionData.permissions)) {
              console.warn(`🛑 RBAC REJECTION: Role ${sessionData.role} attempted to access ${pathname}`);
              return NextResponse.redirect(new URL(
                getAdminLandingPath(sessionData.role, sessionData.permissions),
                request.url
              ));
          }
      }

      // Prevent Staff from entering Supplier (unless Owner/Admin)
      if (isSupplierPath && sessionData.role === 'staff') {
        return NextResponse.redirect(new URL('/lord', request.url));
      }

    } catch (err) {
      console.error("Middleware Auth Error:", err);
      return NextResponse.redirect(new URL('/lord/login', request.url));
    }
  }

  const response = NextResponse.next();
  if ((pathname === '/merchant/onboarding' && request.nextUrl.searchParams.has('invite'))
    || pathname === '/merchant/documents') {
    response.headers.set('Referrer-Policy', 'no-referrer');
  }
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
