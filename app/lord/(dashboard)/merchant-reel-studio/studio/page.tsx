'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Clapperboard, LoaderCircle } from 'lucide-react';
import ReelhouseStudioWorkspace from '@/components/merchant/ReelhouseStudioWorkspace';

type Business = { id: string; business_name: string; trading_name: string | null };
type StudioListResponse = { applications?: Business[]; error?: string };

export default function AdminReelhouseStudioPage() {
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [applicationId, setApplicationId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    fetch('/api/admin/merchant-reel-studio', { cache: 'no-store' })
      .then(async response => {
        const result = await response.json() as StudioListResponse;
        if (!response.ok) throw new Error(result.error || 'Approved businesses could not be loaded.');
        if (!active) return;
        const rows = result.applications || [];
        setBusinesses(rows);
        const requestedId = new URLSearchParams(window.location.search).get('applicationId') || '';
        setApplicationId(rows.some(item => item.id === requestedId) ? requestedId : '');
      })
      .catch(cause => {
        if (active) setError(cause instanceof Error ? cause.message : 'Approved businesses could not be loaded.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  return <main className="min-h-screen bg-slate-950 text-white">
    <header className="border-b border-white/10 bg-slate-900">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-5 sm:px-6">
        <div className="flex items-center gap-3">
          <Link href="/lord/merchant-reel-studio" aria-label="Back to Reelhouse review queue" className="rounded-lg border border-white/15 p-2 text-slate-300 hover:bg-white/5"><ArrowLeft size={18} /></Link>
          <div><p className="text-xs font-black uppercase tracking-[0.25em] text-amber-400">Admin Content Operations</p><h1 className="mt-1 flex items-center gap-2 text-2xl font-black"><Clapperboard size={23} /> Reelhouse Studio</h1></div>
        </div>
        <label className="min-w-64 text-xs font-bold text-slate-300">Approved business
          <select value={applicationId} onChange={event => setApplicationId(event.target.value)} disabled={loading || businesses.length === 0} className="mt-1 h-11 w-full rounded-lg border border-white/10 bg-slate-950 px-3 text-sm text-white disabled:opacity-50">
            <option value="">{loading ? 'Loading businesses…' : 'Choose a business…'}</option>
            {businesses.map(business => <option key={business.id} value={business.id}>{business.trading_name || business.business_name}</option>)}
          </select>
        </label>
      </div>
    </header>
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      {loading && <div role="status" className="flex min-h-40 items-center justify-center gap-3 text-sm text-slate-300"><LoaderCircle className="animate-spin" /> Loading approved businesses…</div>}
      {error && <div role="alert" className="rounded-xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-200">{error}</div>}
      {!loading && !error && !businesses.length && <div className="rounded-xl border border-dashed border-white/15 p-10 text-center text-sm text-slate-400">No approved businesses are available for Reelhouse.</div>}
      {!loading && !error && businesses.length > 0 && !applicationId && <div className="rounded-xl border border-dashed border-white/15 p-10 text-center text-sm text-slate-400">Choose a business to manage its private media, reel projects, brand kit, and publishing drafts.</div>}
      {applicationId && !loading && !error && <ReelhouseStudioWorkspace key={applicationId} adminMode applicationId={applicationId} />}
    </div>
  </main>;
}
