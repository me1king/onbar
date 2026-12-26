'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

type ActivityEvent = 'start' | 'heartbeat' | 'end';
type MutationMethod = 'POST' | 'PUT' | 'PATCH' | 'DELETE';
type MutationSource = 'admin_api' | 'supabase_rest';

interface MutationDescriptor {
  method: MutationMethod;
  target: string;
  source: MutationSource;
  resourceId: string | null;
}

function describeMutation(input: RequestInfo | URL, init?: RequestInit): MutationDescriptor | null {
  const methodText = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
  if (methodText !== 'POST' && methodText !== 'PUT' && methodText !== 'PATCH' && methodText !== 'DELETE') {
    return null;
  }

  const requestUrl = typeof input === 'string'
    ? input
    : input instanceof Request
      ? input.url
      : input.toString();
  const url = new URL(requestUrl, window.location.origin);
  const isAdminApi = url.pathname.startsWith('/api/admin/');
  const isSupabaseRest = window.location.pathname.startsWith('/lord')
    && url.pathname.startsWith('/rest/v1/');
  if (!isAdminApi && !isSupabaseRest) return null;
  if (
    isAdminApi
    && (
      ['/api/admin/audit-logs', '/api/admin/staff-activity', '/api/admin/login', '/api/admin/logout', '/api/admin/staff'].includes(url.pathname)
      || url.pathname.startsWith('/api/admin/staff/')
    )
  ) return null;
  if (isSupabaseRest && url.pathname.startsWith('/rest/v1/audit_logs')) return null;

  const source: MutationSource = isAdminApi ? 'admin_api' : 'supabase_rest';
  const segments = url.pathname.split('/');
  const target = segments.map((segment, index) => {
    if (!segment) return '';
    if (index > 3 && (
      /^[0-9]+$/.test(segment)
      || /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(segment)
      || segment.includes('@')
      || segment.length > 60
      || !/^[a-z0-9._~-]+$/i.test(segment)
    )) return ':id';
    return segment;
  }).join('/');
  if (target.length > 300) return null;

  const idFilter = url.searchParams.get('id')?.replace(/^eq\./, '');
  const pathId = segments.at(-1);
  const candidateId = idFilter || pathId;
  const resourceId = candidateId && (
    /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(candidateId)
    || /^\d{1,20}$/.test(candidateId)
  ) ? candidateId : null;

  return { method: methodText, target, source, resourceId };
}

export default function StaffActivityTracker({ role }: { role: string }) {
  const pathname = usePathname() || '/lord';
  const router = useRouter();
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;
  const [trackingError, setTrackingError] = useState('');

  useEffect(() => {
    if (role.toLowerCase() === 'owner') return;

    const sessionId = crypto.randomUUID();
    let ended = false;
    let active = true;
    let lastInteractionAt = Date.now();
    let lastHeartbeatAt = Date.now();
    let permissionSignature: string | undefined;
    let requestQueue = Promise.resolve();

    const send = (event: ActivityEvent, activeSeconds = 0) => {
      requestQueue = requestQueue.then(async () => {
        if (ended && event === 'heartbeat') return;
        const response = await fetch('/api/admin/staff-activity', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ event, sessionId, route: pathname, activeSeconds }),
          keepalive: event === 'end'
        });
        const result = await response.json() as { error?: string; permissionSignature?: string };
        if (response.status === 401) {
          window.location.assign('/lord/login?reason=access-revoked');
          return;
        }
        if (!response.ok) {
          throw new Error(result.error || 'Staff activity could not be saved.');
        }
        if (result.permissionSignature) {
          if (permissionSignature && permissionSignature !== result.permissionSignature) {
            permissionSignature = result.permissionSignature;
            router.refresh();
          } else {
            permissionSignature = result.permissionSignature;
          }
        }
        if (active) setTrackingError('');
      }).catch(error => {
        console.error('[StaffActivity] Could not record staff page activity:', error);
        if (active) setTrackingError(
          error instanceof Error ? error.message : 'Staff activity could not be saved.'
        );
      });
    };

    const getActiveSeconds = () => {
      const now = Date.now();
      const recentlyUsed = now - lastInteractionAt <= 60_000;
      const visible = document.visibilityState === 'visible';
      const seconds = visible && recentlyUsed
        ? Math.floor((now - Math.max(lastHeartbeatAt, lastInteractionAt)) / 1000)
        : 0;
      lastHeartbeatAt = now;
      return Math.min(60, Math.max(0, seconds));
    };

    const markInteraction = () => {
      lastInteractionAt = Date.now();
    };
    const heartbeat = () => send('heartbeat', getActiveSeconds());
    const finish = () => {
      if (ended) return;
      ended = true;
      window.clearInterval(interval);
      send('end', getActiveSeconds());
    };

    void send('start');
    const interval = window.setInterval(heartbeat, 30_000);
    window.addEventListener('pointerdown', markInteraction, { passive: true });
    window.addEventListener('keydown', markInteraction);
    window.addEventListener('scroll', markInteraction, { passive: true });
    window.addEventListener('touchstart', markInteraction, { passive: true });
    window.addEventListener('pagehide', finish);

    return () => {
      finish();
      active = false;
      window.removeEventListener('pointerdown', markInteraction);
      window.removeEventListener('keydown', markInteraction);
      window.removeEventListener('scroll', markInteraction);
      window.removeEventListener('touchstart', markInteraction);
      window.removeEventListener('pagehide', finish);
    };
  }, [pathname, role, router]);

  useEffect(() => {
    if (role.toLowerCase() === 'owner') return;

    const previousFetch = window.fetch;
    const nativeFetch = previousFetch.bind(window);
    let active = true;
    const pendingAudits = new Set<{ createdAt: number; resourceId: string | null; timer: number }>();

    const reportMutation = async (mutation: MutationDescriptor, status: number) => {
      const response = await nativeFetch('/api/admin/staff-activity', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event: 'action',
          sessionId: crypto.randomUUID(),
          route: pathnameRef.current,
          mutation: { ...mutation, status }
        }),
        keepalive: true
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Admin action could not be recorded.');
      if (active) setTrackingError('');
    };

    const markExplicitAudit = (event: Event) => {
      const resourceId = (event as CustomEvent<{ resourceId?: unknown }>).detail?.resourceId;
      const now = Date.now();
      const recentMutations = [...pendingAudits]
        .filter(pending => now - pending.createdAt < 10_000)
        .sort((left, right) => right.createdAt - left.createdAt);
      const matchingMutation = typeof resourceId === 'string'
        ? recentMutations.find(pending => pending.resourceId === resourceId)
        : recentMutations.length === 1 ? recentMutations[0] : undefined;
      if (!matchingMutation) return;
      window.clearTimeout(matchingMutation.timer);
      pendingAudits.delete(matchingMutation);
    };
    window.addEventListener('admin-audit-recorded', markExplicitAudit);

    const trackedFetch: typeof window.fetch = async (input, init) => {
      const mutation = describeMutation(input, init);
      let response: Response;
      try {
        response = await nativeFetch(input, init);
      } catch (error) {
        if (mutation) {
          const pending = {
            createdAt: Date.now(),
            resourceId: mutation.resourceId,
            timer: 0
          };
          pending.timer = window.setTimeout(() => {
            pendingAudits.delete(pending);
            void reportMutation(mutation, 0).catch(cause => {
              console.error('[StaffActivity] Could not record a failed admin action:', cause);
              if (active) setTrackingError(
                cause instanceof Error ? cause.message : 'Admin action could not be recorded.'
              );
            });
          }, 1500);
          pendingAudits.add(pending);
        }
        throw error;
      }
      if (mutation) {
        const pending = {
          createdAt: Date.now(),
          resourceId: mutation.resourceId,
          timer: 0
        };
        pending.timer = window.setTimeout(() => {
          pendingAudits.delete(pending);
          void reportMutation(mutation, response.status).catch(error => {
            console.error('[StaffActivity] Could not record an admin action:', error);
            if (active) setTrackingError(
              error instanceof Error ? error.message : 'Admin action could not be recorded.'
            );
          });
        }, 1500);
        pendingAudits.add(pending);
      }
      return response;
    };

    window.fetch = trackedFetch;
    return () => {
      active = false;
      window.removeEventListener('admin-audit-recorded', markExplicitAudit);
      pendingAudits.forEach(pending => window.clearTimeout(pending.timer));
      if (window.fetch === trackedFetch) window.fetch = previousFetch;
    };
  }, [role]);

  if (role.toLowerCase() === 'owner') return null;

  return (
    <p
      className={`mb-3 rounded-lg px-3 py-2 text-xs ${trackingError ? 'bg-rose-50 text-rose-700' : 'bg-slate-100 text-slate-600'}`}
      role={trackingError ? 'alert' : 'status'}
    >
      {trackingError
        ? `Staff activity tracking unavailable: ${trackingError}`
        : 'Staff activity logging records page paths and approximate active time only. It does not capture page contents or keystrokes; active time is an estimate, not payroll evidence.'}
    </p>
  );
}
