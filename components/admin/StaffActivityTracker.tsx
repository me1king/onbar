'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

type ActivityEvent = 'start' | 'heartbeat' | 'end';

export default function StaffActivityTracker({ role }: { role: string }) {
  const pathname = usePathname() || '/lord';
  const router = useRouter();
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
