'use client';

import { Clock3 } from 'lucide-react';

export default function DeliveryEtaCard({
  status,
  etaMinutes,
  basis,
  updatedAt
}: {
  status: string;
  etaMinutes: number | null;
  basis: 'route' | 'dispatch' | null;
  updatedAt?: string | null;
}) {
  const isComplete = ['delivered', 'completed'].includes(status.trim().toLowerCase());
  if (isComplete) return null;

  const parsedUpdatedAt = updatedAt ? new Date(updatedAt) : null;
  const hasUpdatedAt = parsedUpdatedAt && Number.isFinite(parsedUpdatedAt.getTime());

  return (
    <div className="flex items-start gap-3">
      <Clock3 className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
      <div>
        <p className="text-sm font-bold text-slate-950">
          {etaMinutes === null ? 'Arrival estimate not available yet' : etaMinutes < 1 ? 'Less than 1 min' : `About ${etaMinutes} min`}
        </p>
        {etaMinutes === null ? (
          <p className="mt-1 text-xs leading-5 text-slate-600">
            We’ll show an estimate when current dispatch or rider-route information is available.
          </p>
        ) : (
          <>
            <p className="mt-1 text-xs leading-5 text-slate-600">
              {basis === 'route'
                ? 'Calculated from the latest rider position. Traffic and delivery conditions can change the actual arrival time.'
                : 'Based on the latest dispatch estimate. We’ll update it when new delivery information is available.'}
            </p>
            {hasUpdatedAt && parsedUpdatedAt && (
              <p className="mt-1 text-[11px] text-slate-500">
                {basis === 'route' ? 'Rider position updated' : 'Estimate updated'}{' '}
                {parsedUpdatedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
