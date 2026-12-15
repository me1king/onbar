'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { MapPin, RefreshCw } from 'lucide-react';

type TrackedDelivery = {
  orderId: number;
  status: string;
  riderName: string;
  location: { latitude: number; longitude: number; updatedAt: string } | null;
  lastLocationUpdateAt: string | null;
  movement: string | null;
};

function distanceMeters(
  first: { latitude: number; longitude: number },
  second: { latitude: number; longitude: number }
) {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const latitudeDelta = radians(second.latitude - first.latitude);
  const longitudeDelta = radians(second.longitude - first.longitude);
  const arc = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(radians(first.latitude)) * Math.cos(radians(second.latitude))
    * Math.sin(longitudeDelta / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(arc), Math.sqrt(1 - arc));
}

export default function MerchantRiderTrackingPanel({
  accessToken,
  applicationId
}: {
  accessToken: string;
  applicationId: string;
}) {
  const [deliveries, setDeliveries] = useState<TrackedDelivery[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [lastCheckedAt, setLastCheckedAt] = useState('');
  const previousLocations = useRef(new Map<number, TrackedDelivery['location']>());

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError('');
    try {
      const response = await fetch(`/api/merchant/rider-tracking?applicationId=${encodeURIComponent(applicationId)}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: 'no-store'
      });
      const result = await response.json() as { deliveries?: TrackedDelivery[]; error?: string };
      if (!response.ok) throw new Error(result.error || 'Active rider locations could not be loaded.');
      setDeliveries((result.deliveries || []).map(delivery => {
        const previous = previousLocations.current.get(delivery.orderId);
        let movement: string | null = null;
        if (delivery.location && previous) {
          if (delivery.location.updatedAt === previous.updatedAt) {
            movement = 'No newer GPS reading since the last check.';
          } else {
            const distance = distanceMeters(previous, delivery.location);
            movement = distance < 35
              ? 'No clear displacement since the last check; small changes can be hidden by GPS rounding.'
              : `Moved about ${Math.round(distance)} m straight-line since the last check.`;
          }
        }
        if (delivery.location) previousLocations.current.set(delivery.orderId, delivery.location);
        else previousLocations.current.delete(delivery.orderId);
        return { ...delivery, movement };
      }));
      setLastCheckedAt(new Date().toISOString());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Active rider locations could not be loaded.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [accessToken, applicationId]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load(true);
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [load]);

  return (
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 text-slate-900">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2"><MapPin className="text-emerald-700" size={19} /><h3 className="font-black">Active delivery rider locations</h3></div>
          <p className="mt-1 max-w-3xl text-xs leading-5 text-slate-600">
          Owner and manager view for active orders at this location. Only the rider’s latest point is shown, rounded for privacy, and it expires from view after two minutes. Movement is a temporary straight-line comparison between checks; no route history is stored or shown.
          </p>
        </div>
        <button type="button" onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold disabled:opacity-50">
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Refresh
        </button>
      </div>
      {error && (
        <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <p>{error}</p>
          {error.includes('require an active Growth') && <a className="mt-1 inline-block font-bold underline" href="/merchant/billing">View merchant plans</a>}
        </div>
      )}
      {loading ? <p role="status" className="text-sm text-slate-500">Checking active deliveries…</p>
        : !error && !deliveries.length ? <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">No active assigned deliveries at this location.</p>
          : <div className="grid gap-3 md:grid-cols-2">{deliveries.map(delivery => (
            <article key={delivery.orderId} className="rounded-xl border border-slate-200 p-4">
              <div className="flex items-start justify-between gap-3">
                <div><p className="font-black">Order #{delivery.orderId}</p><p className="text-sm text-slate-600">{delivery.riderName}</p></div>
                <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-[10px] font-black uppercase text-emerald-800">{delivery.status}</span>
              </div>
              {delivery.location ? (
                <>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <p className="text-slate-600">Updated {new Date(delivery.location.updatedAt).toLocaleTimeString()}</p>
                    <a
                      href={`https://www.openstreetmap.org/?mlat=${delivery.location.latitude}&mlon=${delivery.location.longitude}#map=16/${delivery.location.latitude}/${delivery.location.longitude}`}
                      target="_blank"
                      rel="noreferrer"
                      className="font-bold text-emerald-800 underline"
                    >
                      Open latest location map
                    </a>
                  </div>
                  {delivery.movement && <p className="mt-2 text-xs font-semibold text-slate-700">{delivery.movement}</p>}
                </>
              ) : (
                <p className="mt-3 text-xs text-slate-500">
                  {delivery.lastLocationUpdateAt
                    ? `Last rider update ${new Date(delivery.lastLocationUpdateAt).toLocaleTimeString()} is older than two minutes.`
                    : 'No fresh GPS update is available. The rider may need to go online and enable location sharing.'}
                </p>
              )}
            </article>
          ))}</div>}
      {lastCheckedAt && <p className="text-[11px] text-slate-400">Last checked {new Date(lastCheckedAt).toLocaleTimeString()} · refreshes every 30 seconds while this page is visible</p>}
    </section>
  );
}
