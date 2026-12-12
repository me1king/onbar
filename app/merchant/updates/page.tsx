'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Bell, ExternalLink, Megaphone, RefreshCw, Sparkles } from 'lucide-react';
import { supabase } from '@/lib/supabaseClient';
import { featureHistory } from '@/lib/featureHistory';
import { platformUpdateDate } from '@/lib/platformUpdates.mjs';

type MerchantUpdate = {
  id: string;
  title: string;
  message: string;
  content_type: 'update' | 'offer' | 'feature';
  action_url: string | null;
  is_active?: boolean;
  starts_at?: string;
  ends_at?: string | null;
  created_at: string;
  target_audience?: 'all' | 'customer' | 'merchant' | 'rider';
  is_history?: boolean;
};

export default function MerchantUpdatesPage() {
  const [updates, setUpdates] = useState<MerchantUpdate[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const loadUpdates = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const headers = new Headers();
      if (supabase) {
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.access_token) headers.set('Authorization', `Bearer ${session.access_token}`);
      }
      const response = await fetch('/api/platform-updates', { headers, cache: 'no-store' });
      const result = await response.json() as {
        updates?: MerchantUpdate[];
        audience?: string;
        error?: string;
      };
      if (!response.ok) throw new Error(result.error || 'Merchant updates could not be loaded.');
      if (result.audience !== 'merchant' && result.audience !== 'admin') {
        throw new Error('Sign in with an approved merchant account or active merchant staff account to view this board.');
      }
      const now = Date.now();
      const liveUpdates = (result.updates || []).filter(update => {
        const visibleAudience = update.target_audience === 'all' || update.target_audience === 'merchant';
        const started = !update.starts_at || new Date(update.starts_at).getTime() <= now;
        const notEnded = !update.ends_at || new Date(update.ends_at).getTime() > now;
        return visibleAudience && update.is_active !== false && started && notEnded;
      });
      const historicalReleases: MerchantUpdate[] = featureHistory
        .filter(release => release.audiences.includes('all') || release.audiences.includes('merchant'))
        .map(release => ({
          id: release.id,
          title: release.title,
          message: release.message,
          content_type: 'feature',
          action_url: null,
          created_at: `${release.date}T12:00:00Z`,
          is_history: true
        }));
      setUpdates([...liveUpdates, ...historicalReleases]
          .sort((left, right) => new Date(platformUpdateDate(right)).getTime() - new Date(platformUpdateDate(left)).getTime()));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Merchant updates could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUpdates();
  }, [loadUpdates]);

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 text-slate-950 sm:px-8">
      <div className="mx-auto max-w-4xl">
        <Link href="/merchant/dashboard" className="text-sm font-bold text-indigo-800 underline underline-offset-4">
          Back to merchant workspace
        </Link>
        <header className="mt-8 flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl">
            <p className="inline-flex items-center gap-2 text-xs font-black uppercase tracking-[0.2em] text-indigo-700">
              <Bell size={15} /> Merchant notification board
            </p>
            <h1 className="mt-3 text-4xl font-black tracking-tight sm:text-5xl">What’s new</h1>
            <p className="mt-4 text-base leading-7 text-slate-600">
              Browse the historical feature archive and the latest service announcements selected for merchants. Admins publish new updates from the Admin Updates page.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadUpdates()}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-bold disabled:opacity-60"
          >
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} /> Refresh
          </button>
        </header>
        {!error && <p className="mt-4 text-xs text-slate-500">Showing releases for merchants and all audiences.</p>}

        {error && (
          <p role="alert" className="mt-6 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
            {error}
          </p>
        )}
        {loading && <p className="mt-8 text-sm text-slate-500">Loading merchant announcements…</p>}
        {!loading && !error && updates.length === 0 && (
          <p className="mt-8 rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-slate-600">
            No merchant feature releases or announcements are available yet.
          </p>
        )}

        <p className="mt-6 text-xs leading-5 text-slate-500">
          The historical archive uses the project records available from August 2026 onward. June and July release records are not present in the repository history, so they are not backdated or guessed.
        </p>

        <section className="mt-8 grid gap-4">
          {updates.map(update => (
            <article
              key={update.id}
              className={`rounded-3xl border bg-white p-6 shadow-sm ${
                update.content_type === 'feature' ? 'border-indigo-200' : 'border-slate-200'
              }`}
            >
              <div className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.16em] text-indigo-800">
                {update.content_type === 'feature' ? <Sparkles size={14} /> : <Megaphone size={14} />}
                {update.content_type === 'feature' ? 'Feature release' : 'Merchant update'}
                {update.is_history && <span className="rounded-full bg-slate-100 px-2 py-1 text-[9px] text-slate-500">Archive</span>}
              </div>
              <h2 className="mt-3 text-xl font-black">{update.title}</h2>
              <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-600">{update.message}</p>
              <p className="mt-4 text-xs text-slate-400">
                {update.is_history || update.content_type === 'feature' ? 'Released' : 'Published'} {new Date(platformUpdateDate(update)).toLocaleDateString()}
              </p>
              {update.action_url && (
                <Link
                  href={update.action_url}
                  className="mt-4 inline-flex items-center gap-2 rounded-lg bg-indigo-800 px-3 py-2 text-sm font-bold text-white"
                >
                  Open feature <ExternalLink size={14} />
                </Link>
              )}
            </article>
          ))}
        </section>
      </div>
    </main>
  );
}
