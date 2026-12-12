'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ExternalLink, Gift, Megaphone, RefreshCw, Sparkles } from 'lucide-react';
import { supabase } from '@/lib/supabaseClient';
import { featureHistory } from '@/lib/featureHistory';
import { platformUpdateDate } from '@/lib/platformUpdates.mjs';

type Update = {
  id: string;
  title: string;
  message: string;
  target_audience: 'all' | 'customer' | 'merchant' | 'rider';
  content_type: 'update' | 'offer' | 'feature';
  action_url: string | null;
  is_active: boolean;
  starts_at: string;
  ends_at: string | null;
  created_at: string;
  is_history?: boolean;
};

const audienceLabel: Record<Update['target_audience'], string> = {
  all: 'Everyone',
  customer: 'Customers',
  merchant: 'Merchants',
  rider: 'Riders'
};

export default function UpdatesPage() {
  const [updates, setUpdates] = useState<Update[]>([]);
  const [audience, setAudience] = useState('customer');
  const [isAdmin, setIsAdmin] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  async function loadUpdates() {
    setLoading(true);
    setError('');
    try {
      const headers = new Headers();
      const riderToken = typeof window !== 'undefined' ? localStorage.getItem('ob_rider_token') : null;
      if (riderToken) {
        headers.set('Authorization', `Bearer ${riderToken}`);
      } else if (supabase) {
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.access_token) headers.set('Authorization', `Bearer ${session.access_token}`);
      }
      const response = await fetch('/api/platform-updates', { headers, cache: 'no-store' });
      const result = await response.json() as { updates?: Update[]; audience?: string; error?: string };
      if (!response.ok) throw new Error(result.error || 'Updates could not be loaded.');
      setAudience(result.audience || 'customer');
      setIsAdmin(result.audience === 'admin');
      const currentAudience = result.audience || 'customer';
      const historicalReleases: Update[] = featureHistory
        .filter(release => currentAudience === 'admin'
          || release.audiences.includes('all')
          || release.audiences.includes(currentAudience as 'customer' | 'merchant' | 'rider'))
        .map(release => ({
          id: release.id,
          title: release.title,
          message: release.message,
          target_audience: 'all',
          content_type: 'feature',
          action_url: null,
          is_active: true,
          starts_at: `${release.date}T00:00:00Z`,
          ends_at: null,
          created_at: `${release.date}T12:00:00Z`,
          is_history: true
        }));
      setUpdates([...(result.updates || []), ...historicalReleases]
          .sort((left, right) => new Date(platformUpdateDate(right)).getTime() - new Date(platformUpdateDate(left)).getTime()));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Updates could not be loaded.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadUpdates();
  }, []);

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-12 text-slate-950 sm:px-8">
      <div className="mx-auto max-w-4xl">
        <Link href="/" className="text-sm font-bold text-emerald-800 underline underline-offset-4">Back to Online Bar</Link>
        <header className="mt-8 flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl">
            <p className="text-xs font-black uppercase tracking-[0.2em] text-emerald-700">Product updates</p>
            <h1 className="mt-3 text-4xl font-black tracking-tight sm:text-5xl">Features, updates and offers</h1>
            <p className="mt-4 text-base leading-7 text-slate-600">
              Showing {isAdmin ? 'all audience updates, offers, and the feature archive' : `updates and archived releases for ${audienceLabel[audience as Update['target_audience']] || 'you'}`}.
            </p>
          </div>
          <button type="button" onClick={() => void loadUpdates()} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-bold">
            <RefreshCw size={16} /> Refresh
          </button>
        </header>

        {isAdmin && (
          <aside className="mt-6 rounded-2xl border border-indigo-200 bg-indigo-50 p-5">
            <p className="font-black text-indigo-950">Admin overview</p>
            <p className="mt-1 text-sm leading-6 text-indigo-900">This view includes every update, offer, audience, and publication state.</p>
            <div className="mt-3 flex flex-wrap gap-3 text-sm font-bold">
              <Link className="underline" href="/lord/updates">Manage platform updates</Link>
              <Link className="underline" href="/lord/merchant-pilots">Merchant billing offers</Link>
              <Link className="underline" href="/lord/market">Marketplace offers</Link>
              <Link className="underline" href="/lord/coupons">Customer deals</Link>
            </div>
          </aside>
        )}

        {error && <p role="alert" className="mt-6 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}</p>}
        {loading && <p className="mt-8 text-sm text-slate-500">Loading updates for your account…</p>}
        {!loading && !error && updates.length === 0 && (
          <p className="mt-8 rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-slate-600">
            No active updates or offers for this audience right now.
          </p>
        )}

        <p className="mt-6 text-xs leading-5 text-slate-500">
          The historical archive is reconstructed from available project records beginning August 2026. June and July release history is not present in the repository, so those dates are not guessed.
        </p>

        <section className="mt-8 grid gap-4 sm:grid-cols-2">
          {updates.map(update => (
            <article key={update.id} className={`rounded-3xl border bg-white p-6 shadow-sm ${
              update.content_type === 'offer' ? 'border-amber-200'
                : update.content_type === 'feature' ? 'border-indigo-200'
                  : 'border-slate-200'
            }`}>
              <div className="flex items-center justify-between gap-3">
                <p className={`inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.16em] ${
                  update.content_type === 'offer' ? 'text-amber-800'
                    : update.content_type === 'feature' ? 'text-indigo-800'
                      : 'text-emerald-700'
                }`}>
                  {update.content_type === 'offer'
                    ? <Gift size={13} />
                    : update.content_type === 'feature'
                      ? <Sparkles size={13} />
                      : <Megaphone size={13} />}
                  {update.content_type === 'feature' ? 'Feature release' : update.content_type === 'offer' ? 'Offer' : 'Update'}
                </p>
                {update.is_history
                  ? <span className="text-[10px] font-bold uppercase text-slate-500">Historical archive</span>
                  : isAdmin && <span className="text-[10px] font-bold uppercase text-slate-500">{audienceLabel[update.target_audience]} · {update.is_active ? 'Active' : 'Inactive'}</span>}
              </div>
              <h2 className="mt-3 text-xl font-black">{update.title}</h2>
              <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-600">{update.message}</p>
              <p className="mt-4 text-xs text-slate-400">
                {update.is_history || update.content_type === 'feature' ? 'Released' : 'Published'} {new Date(platformUpdateDate(update)).toLocaleDateString()}
              </p>
              {update.action_url && (
                <Link href={update.action_url} className="mt-4 inline-flex items-center gap-2 rounded-lg bg-emerald-800 px-3 py-2 text-sm font-bold text-white">
                  View details <ExternalLink size={14} />
                </Link>
              )}
            </article>
          ))}
        </section>

        <aside className="mt-8 rounded-2xl border border-slate-200 bg-white p-5 text-sm leading-6 text-slate-600">
          Offers and feature availability depend on account eligibility, consent, merchant setup, and rollout terms. In-app updates do not send SMS, WhatsApp, or email.
        </aside>
      </div>
    </main>
  );
}
