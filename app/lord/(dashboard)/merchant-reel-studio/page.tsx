'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Check, Clock3, Clapperboard, RefreshCw, ShieldCheck, X } from 'lucide-react';

type ReviewPost = {
  id: string;
  application_id: string;
  project_id: string;
  title: string;
  caption: string;
  hashtags: string;
  platforms: string[];
  scheduled_at: string | null;
  status: string;
  created_by: string;
  submitted_at: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  created_at: string;
  application: { id: string; business_name: string; trading_name: string | null } | null;
  project: {
    name: string;
    project_data: { clips?: Array<{ assetId: string; duration: number }>; caption?: string };
    renderedAsset: { fileName: string; mimeType: string; url: string | null } | null;
  } | null;
};

type ReelEvent = {
  id: number;
  application_id: string;
  post_id: string | null;
  actor: string;
  event_type: string;
  details: Record<string, unknown>;
  created_at: string;
};

type QueueResponse = { posts: ReviewPost[]; events: ReelEvent[]; error?: string };

function dateTime(value: string) {
  return new Intl.DateTimeFormat('en-KE', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Africa/Nairobi'
  }).format(new Date(value));
}

export default function MerchantReelStudioAdminPage() {
  const [posts, setPosts] = useState<ReviewPost[]>([]);
  const [events, setEvents] = useState<ReelEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [workingId, setWorkingId] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [filter, setFilter] = useState('pending_review');

  const loadQueue = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch('/api/admin/merchant-reel-studio', { cache: 'no-store' });
      const result = await response.json() as QueueResponse;
      if (!response.ok) throw new Error(result.error || 'Reelhouse review queue could not be loaded.');
      setPosts(result.posts || []);
      setEvents(result.events || []);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Reelhouse review queue could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadQueue();
    const interval = window.setInterval(() => void loadQueue(), 60_000);
    return () => window.clearInterval(interval);
  }, [loadQueue]);

  const visiblePosts = useMemo(() => filter === 'all' ? posts : posts.filter(post => post.status === filter), [filter, posts]);

  async function review(post: ReviewPost, decision: 'approved' | 'rejected') {
    let note = '';
    if (decision === 'approved') {
      if (!window.confirm(`Approve “${post.title}” for the merchant's OnBar queue? This will NOT publish to social platforms.`)) return;
      note = window.prompt('Optional review note for the merchant:', '') ?? '';
    } else {
      const entered = window.prompt('Explain why this submission is rejected (at least 5 characters):', '');
      if (entered === null) return;
      note = entered.trim();
      if (note.length < 5) {
        setError('A rejection note must contain at least five characters.');
        return;
      }
    }

    setWorkingId(post.id);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/admin/merchant-reel-studio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ postId: post.id, decision, note })
      });
      const result = await response.json() as { message?: string; error?: string };
      if (!response.ok) throw new Error(result.error || 'The review decision could not be saved.');
      setMessage(result.message || 'Review decision recorded.');
      await loadQueue();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The review decision could not be saved.');
    } finally {
      setWorkingId('');
    }
  }

  const pendingCount = posts.filter(post => post.status === 'pending_review').length;
  const statusColor: Record<string, string> = {
    draft: 'bg-slate-100 text-slate-700',
    pending_review: 'bg-amber-100 text-amber-950',
    approved: 'bg-emerald-100 text-emerald-900',
    scheduled: 'bg-violet-100 text-violet-900',
    rejected: 'bg-rose-100 text-rose-900',
    cancelled: 'bg-slate-100 text-slate-600'
  };

  return (
    <main className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-5 sm:px-6">
          <div className="flex items-center gap-3">
            <Link href="/lord" aria-label="Back to admin dashboard" className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50"><ArrowLeft size={18} /></Link>
            <div>
              <p className="text-xs font-black uppercase tracking-[0.25em] text-primary">Merchant Content Operations</p>
              <h1 className="mt-1 flex items-center gap-2 text-2xl font-black sm:text-3xl"><Clapperboard size={24} /> Reelhouse Review Queue</h1>
              <p className="mt-1 text-xs text-slate-500">Review merchant submissions; approval is not social publishing.</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/lord/merchant-reel-studio/studio" className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-sm font-bold text-white hover:bg-slate-700"><Clapperboard size={16} /> Open Studio</Link>
            <button type="button" onClick={() => void loadQueue()} disabled={loading} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"><RefreshCw size={16} /> Refresh</button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {(error || message) && <div role={error ? 'alert' : 'status'} className={`mb-5 rounded-xl p-4 text-sm ${error ? 'bg-rose-50 text-rose-800' : 'bg-emerald-50 text-emerald-800'}`}>{error || message}</div>}
        <div className="mb-5 grid gap-3 sm:grid-cols-3">
          <article className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-xs font-black uppercase text-slate-500">Awaiting review</p><p className="mt-2 text-3xl font-black text-amber-600">{pendingCount}</p></article>
          <article className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-xs font-black uppercase text-slate-500">Total entries</p><p className="mt-2 text-3xl font-black">{posts.length}</p></article>
          <article className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-xs font-black uppercase text-slate-500">Current platform state</p><p className="mt-2 flex items-center gap-2 text-sm font-black text-amber-800"><ShieldCheck size={17} /> No merchant auto-publisher connected</p></article>
        </div>

        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">{[['pending_review', 'Awaiting review'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['all', 'All entries']].map(([value, label]) => <button key={value} type="button" onClick={() => setFilter(value)} className={`rounded-lg px-3 py-2 text-xs font-black ${filter === value ? 'bg-slate-900 text-white' : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100'}`}>{label}{value === 'pending_review' ? ` (${pendingCount})` : ''}</button>)}</div>
          <span className="inline-flex items-center gap-1 text-xs text-slate-500"><Clock3 size={14} /> Refreshes every minute</span>
        </div>

        {loading && posts.length === 0 ? <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">Loading review queue…</div>
          : visiblePosts.length === 0 ? <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">{filter === 'pending_review' ? 'No merchant submissions are waiting for review.' : 'No entries match this filter.'}</div>
            : <div className="space-y-4">{visiblePosts.map(post => {
              const awaitingReview = post.status === 'pending_review';
              const businessName = post.application?.trading_name || post.application?.business_name || 'Merchant business';
              return <article key={post.id} className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:grid-cols-[minmax(240px,.75fr)_minmax(300px,1fr)]">
                <div className="overflow-hidden rounded-xl bg-slate-950">
                  {post.project?.renderedAsset?.url && post.project.renderedAsset.mimeType.startsWith('video/')
                    ? <video controls playsInline src={post.project.renderedAsset.url} className="max-h-[34rem] w-full object-contain" />
                    : <div className="flex min-h-56 flex-col items-center justify-center gap-2 p-6 text-center text-sm text-slate-300"><Clapperboard size={28} className="text-amber-300" />{post.project?.renderedAsset?.fileName || 'Submitted project has no rendered preview'}</div>}
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-black uppercase tracking-wide text-primary">{businessName}</p><h2 className="mt-1 text-xl font-black">{post.title}</h2></div><span className={`rounded-full px-3 py-1 text-[10px] font-black uppercase ${statusColor[post.status] || 'bg-slate-100 text-slate-600'}`}>{post.status.replaceAll('_', ' ')}</span></div>
                  <p className="mt-2 text-xs text-slate-500">{post.platforms.map(platform => platform[0].toUpperCase() + platform.slice(1)).join(', ')} · Submitted {post.submitted_at ? dateTime(post.submitted_at) : dateTime(post.created_at)}{post.scheduled_at ? ` · Requested ${dateTime(post.scheduled_at)}` : ''}</p>
                  <p className="mt-3 text-xs text-slate-500">Project: <span className="font-bold text-slate-700">{post.project?.name || 'Unknown project'}</span> · {post.project?.project_data.clips?.length || 0} timeline clips</p>
                  {post.caption && <p className="mt-4 whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-sm text-slate-700">{post.caption}</p>}
                  {post.hashtags && <p className="mt-2 text-sm text-slate-600">{post.hashtags}</p>}
                  {post.review_note && <p className="mt-3 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">Previous review note: {post.review_note}</p>}
                  {awaitingReview && <div className="mt-5 flex flex-wrap gap-2">
                    <button type="button" onClick={() => void review(post, 'approved')} disabled={workingId !== ''} className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-black text-white hover:bg-emerald-800 disabled:opacity-50"><Check size={16} />{workingId === post.id ? 'Saving…' : 'Approve in OnBar'}</button>
                    <button type="button" onClick={() => void review(post, 'rejected')} disabled={workingId !== ''} className="inline-flex items-center gap-2 rounded-lg border border-rose-200 px-4 py-2.5 text-sm font-black text-rose-700 hover:bg-rose-50 disabled:opacity-50"><X size={16} />Reject with note</button>
                  </div>}
                  {post.status === 'scheduled' || post.status === 'approved' ? <p className="mt-5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs font-semibold text-amber-900">Approval only updates the OnBar review queue. This entry is not posted or scheduled on the external social platform.</p> : null}
                </div>
              </article>;
            })}</div>}

        <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="text-lg font-black">Review activity log</h2>
          <p className="mt-1 text-xs text-slate-500">Append-only actions recorded against merchant submissions.</p>
          {events.length ? <ol className="mt-4 divide-y divide-slate-100">{events.slice(0, 40).map(event => <li key={event.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-xs"><span><strong className="text-slate-800">{event.event_type.replaceAll('_', ' ')}</strong> · {event.actor}{event.post_id ? ` · ${posts.find(post => post.id === event.post_id)?.title || 'Publishing entry'}` : ''}</span><time className="text-slate-500">{dateTime(event.created_at)}</time></li>)}</ol> : <p className="mt-4 text-sm text-slate-500">No Reelhouse activity has been recorded yet.</p>}
        </section>
      </div>
    </main>
  );
}
