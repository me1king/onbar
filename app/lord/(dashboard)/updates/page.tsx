'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Gift, Megaphone, RefreshCw, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { featureHistory } from '@/lib/featureHistory';
import { platformUpdateDate } from '@/lib/platformUpdates.mjs';

type PlatformUpdate = {
  id: string;
  title: string;
  message: string;
  target_audience: 'all' | 'customer' | 'merchant' | 'rider';
  content_type: 'update' | 'offer' | 'feature';
  action_url: string | null;
  is_active: boolean;
  starts_at: string;
  ends_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_by: string | null;
  updated_at: string;
  is_history?: boolean;
};

const audiences = [
  { value: 'all', label: 'Everyone' },
  { value: 'customer', label: 'Customers' },
  { value: 'merchant', label: 'Merchants' },
  { value: 'rider', label: 'Riders' }
] as const;

export default function AdminUpdatesPage() {
  const [updates, setUpdates] = useState<PlatformUpdate[]>([]);
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [targetAudience, setTargetAudience] = useState<(typeof audiences)[number]['value']>('all');
  const [contentType, setContentType] = useState<'update' | 'offer' | 'feature'>('update');
  const [actionUrl, setActionUrl] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function loadUpdates() {
    setLoading(true);
    setError('');
    const historicalReleases = featureHistory.map((release): PlatformUpdate => ({
      id: release.id,
      title: release.title,
      message: release.message,
      target_audience: release.audiences.includes('all') ? 'all' : release.audiences[0],
      content_type: 'feature',
      action_url: null,
      is_active: true,
      starts_at: `${release.date}T00:00:00Z`,
      ends_at: null,
      created_by: 'Repository history archive',
      created_at: `${release.date}T12:00:00Z`,
      updated_by: null,
      updated_at: `${release.date}T12:00:00Z`,
      is_history: true
    }))
      .sort((left, right) => new Date(platformUpdateDate(right)).getTime() - new Date(platformUpdateDate(left)).getTime());
    setUpdates(historicalReleases);
    try {
      const response = await fetch('/api/platform-updates', { cache: 'no-store' });
      const result = await response.json() as { updates?: PlatformUpdate[]; error?: string };
      if (!response.ok) throw new Error(result.error || 'Updates could not be loaded.');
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

  async function publishUpdate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/platform-updates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          message,
          targetAudience,
          contentType,
          actionUrl,
          startsAt,
          endsAt
        })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Update could not be published.');
      setTitle('');
      setMessage('');
      setActionUrl('');
      setStartsAt('');
      setEndsAt('');
      setNotice('Published. The selected audience can now see this update in Updates.');
      await loadUpdates();
    } catch (publishError) {
      setError(publishError instanceof Error ? publishError.message : 'Update could not be published.');
    } finally {
      setSaving(false);
    }
  }

  async function setActive(update: PlatformUpdate) {
    setError('');
    try {
      const response = await fetch('/api/platform-updates', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: update.id, isActive: !update.is_active })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Publication state could not be changed.');
      await loadUpdates();
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : 'Publication state could not be changed.');
    }
  }

  return (
    <div className="min-h-screen space-y-8 bg-slate-50 p-6 text-slate-950 sm:p-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-black uppercase tracking-[0.2em] text-emerald-700">Communications</p>
          <h1 className="mt-2 text-3xl font-black">Feature releases, updates and offers</h1>
          <p className="mt-2 max-w-2xl text-sm text-slate-600">Keep a dated feature-release record and publish it to the people it affects. Customers, merchants, and riders only see content addressed to them; admins can audit every audience.</p>
        </div>
        <Button variant="outline" onClick={() => void loadUpdates()}><RefreshCw className="mr-2 h-4 w-4" /> Refresh all</Button>
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <Card className="p-6 sm:p-8">
          <h2 className="text-xl font-black">Record feature release or publish update</h2>
          <form onSubmit={event => void publishUpdate(event)} className="mt-5 space-y-4">
            <label className="block text-sm font-bold">
              Title
              <input required minLength={3} maxLength={160} value={title} onChange={event => setTitle(event.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-normal" />
            </label>
            <label className="block text-sm font-bold">
              Details
              <textarea required minLength={5} maxLength={5000} rows={5} value={message} onChange={event => setMessage(event.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-normal" />
            </label>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-sm font-bold">
                Audience
                <select value={targetAudience} onChange={event => setTargetAudience(event.target.value as typeof targetAudience)} className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-normal">
                  {audiences.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
                </select>
              </label>
              <label className="block text-sm font-bold">
                Content type
                <select value={contentType} onChange={event => setContentType(event.target.value as typeof contentType)} className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-normal">
                  <option value="update">Product/service update</option>
                  <option value="feature">Feature release · changelog</option>
                  <option value="offer">Offer</option>
                </select>
              </label>
            </div>
            <label className="block text-sm font-bold">
              Optional in-app link
              <input value={actionUrl} onChange={event => setActionUrl(event.target.value)} placeholder="/merchant/billing" className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-normal" />
            </label>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-sm font-bold">
                Start time (optional)
                <input type="datetime-local" value={startsAt} onChange={event => setStartsAt(event.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-normal" />
              </label>
              <label className="block text-sm font-bold">
                End time (optional)
                <input type="datetime-local" value={endsAt} onChange={event => setEndsAt(event.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-normal" />
              </label>
            </div>
            {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
            {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
            <Button type="submit" disabled={saving} className="w-full">{saving ? 'Publishing…' : 'Publish to Updates'}</Button>
          </form>
        </Card>

        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xl font-black">All releases, updates and offers ({updates.length})</h2>
            <Link href="/updates" className="text-sm font-bold text-emerald-800 underline">View public Updates page</Link>
            <Link href="/merchant/updates" className="text-sm font-bold text-indigo-800 underline">Preview merchant board</Link>
          </div>
          {loading && <p className="text-sm text-slate-500">Loading all audiences…</p>}
          {!loading && updates.length === 0 && <p className="rounded-xl border border-dashed border-slate-300 bg-white p-5 text-sm text-slate-500">No feature releases, updates, or offers have been published yet.</p>}
          {updates.map(update => (
            <Card key={update.id} className="p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  {update.content_type === 'offer'
                    ? <Gift size={16} className="text-amber-700" />
                    : update.content_type === 'feature'
                      ? <Sparkles size={16} className="text-indigo-700" />
                      : <Megaphone size={16} className="text-emerald-700" />}
                  <span className="text-xs font-black uppercase tracking-wide">{update.content_type === 'feature' ? 'Feature release' : update.content_type} · {update.target_audience}</span>
                </div>
                {!update.is_history && (
                  <Button size="sm" variant="outline" onClick={() => void setActive(update)}>{update.is_active ? 'Deactivate' : 'Activate'}</Button>
                )}
              </div>
              <h3 className="mt-3 font-black">{update.title}</h3>
              <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-slate-600">{update.message}</p>
              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
                {update.is_history
                  ? <span>Historical archive · audiences: {featureHistory.find(release => release.id === update.id)?.audiences.join(', ')}</span>
                  : <span>{update.is_active ? 'Active' : 'Inactive'}</span>}
                <span>{update.is_history || update.content_type === 'feature' ? 'Released' : 'Starts'} {new Date(platformUpdateDate(update)).toLocaleString()}</span>
                {update.ends_at && <span>Ends {new Date(update.ends_at).toLocaleString()}</span>}
                {update.created_by && <span>Created by {update.created_by}</span>}
                {update.updated_by && <span>Last changed by {update.updated_by}</span>}
                {update.action_url && <span>Link {update.action_url}</span>}
              </div>
            </Card>
          ))}
          <Card className="p-5">
            <h3 className="font-black">Other offer workspaces</h3>
            <div className="mt-3 flex flex-wrap gap-3 text-sm font-bold text-emerald-800">
              <Link href="/lord/merchant-pilots" className="underline">Merchant billing offers</Link>
              <Link href="/lord/market" className="underline">Marketplace offers</Link>
              <Link href="/lord/coupons" className="underline">Customer coupons</Link>
              <Link href="/lord/broadcast" className="underline">Customer campaigns</Link>
            </div>
          </Card>
        </section>
      </div>
    </div>
  );
}
