'use client';

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { merchantSupabase } from '@/lib/merchantSupabaseClient';
import { calculateCostSafeMarkdown } from '@/lib/merchantExpiryWaste.mjs';

type Location = { id: string; business_name: string; trading_name: string | null };
type ExpiryLot = {
  id: string;
  application_id: string;
  product_id: number;
  lot_code: string;
  supplier_name: string | null;
  expiry_at: string;
  on_hand_quantity: number;
  available_quantity: number;
  product_available_quantity: number;
  on_hold: boolean;
  expiry_status: 'approaching' | 'expires_today' | 'expired';
  product: { name: string; sku: string | null; price: number | null; cost_price: number | null } | null;
};
type ExpiryAction = {
  id: string;
  batch_id: string;
  action_type: 'markdown_suggestion' | 'write_off';
  on_hand_quantity: number;
  quantity: number | null;
  markdown_percent: number | null;
  movement_id: number | null;
  actor: string;
  reason: string;
  created_at: string;
};

const localToday = () => new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
const displayDate = (value: string) => new Date(`${value}T00:00:00`).toLocaleDateString('en-KE', {
  day: 'numeric',
  month: 'short',
  year: 'numeric'
});
const displayTime = (value: string) => new Date(value).toLocaleString('en-KE', {
  dateStyle: 'medium',
  timeStyle: 'short'
});

export default function MerchantExpiryPage() {
  const [token, setToken] = useState('');
  const [locations, setLocations] = useState<Location[]>([]);
  const [applicationId, setApplicationId] = useState('');
  const [lots, setLots] = useState<ExpiryLot[]>([]);
  const [actions, setActions] = useState<ExpiryAction[]>([]);
  const [windowDays, setWindowDays] = useState(30);
  const [loading, setLoading] = useState(true);
  const [savingBatch, setSavingBatch] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadExpiry = useCallback(async (accessToken: string, selectedApplicationId?: string, days = 30) => {
    const query = new URLSearchParams({ windowDays: String(days) });
    if (selectedApplicationId) query.set('applicationId', selectedApplicationId);
    const response = await fetch(`/api/merchant/expiry?${query}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store'
    });
    const result = await response.json() as {
      locations?: Location[];
      applicationId?: string | null;
      lots?: ExpiryLot[];
      actions?: ExpiryAction[];
      error?: string;
    };
    if (!response.ok) throw new Error(result.error || 'Could not load expiry records.');
    setLocations(result.locations || []);
    setApplicationId(result.applicationId || '');
    setLots(result.lots || []);
    setActions(result.actions || []);
  }, []);

  useEffect(() => {
    let active = true;
    async function initialize() {
      try {
        if (!merchantSupabase) throw new Error('Merchant sign-in is not configured.');
        const { data: { session }, error: sessionError } = await merchantSupabase.auth.getSession();
        if (sessionError) throw sessionError;
        if (!session?.access_token) throw new Error('Sign in with the verified account on your approved merchant location.');
        if (active) setToken(session.access_token);
        await loadExpiry(session.access_token);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not load expiry records.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void initialize();
    return () => { active = false; };
  }, [loadExpiry]);

  const expiredLots = useMemo(() => lots.filter(lot => lot.expiry_status === 'expired'), [lots]);
  const approachingLots = useMemo(() => lots.filter(lot => lot.expiry_status !== 'expired'), [lots]);

  async function changeLocation(nextId: string) {
    setApplicationId(nextId);
    setLoading(true);
    setError('');
    try {
      await loadExpiry(token, nextId, windowDays);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load this location.');
    } finally {
      setLoading(false);
    }
  }

  async function changeWindow(days: number) {
    setWindowDays(days);
    setLoading(true);
    setError('');
    try {
      await loadExpiry(token, applicationId || undefined, days);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update the expiry window.');
    } finally {
      setLoading(false);
    }
  }

  async function recordAction(
    event: FormEvent<HTMLFormElement>,
    lot: ExpiryLot,
    actionType: 'markdown_suggestion' | 'write_off'
  ) {
    event.preventDefault();
    if (!token || !applicationId) return;
    const form = new FormData(event.currentTarget);
    const reason = String(form.get('reason') || '');
    const payload = actionType === 'write_off'
      ? { quantity: Number(form.get('quantity')) }
      : { markdownPercent: Number(form.get('markdownPercent')) };
    setSavingBatch(lot.id);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/merchant/expiry', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ applicationId, batchId: lot.id, actionType, reason, ...payload })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Could not record this expiry action.');
      setNotice(actionType === 'write_off'
        ? 'Waste recorded in the inventory ledger. The original movement history was preserved.'
        : 'Markdown suggestion saved for this lot. Customer order prices were not changed.');
      await loadExpiry(token, applicationId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not record this expiry action.');
    } finally {
      setSavingBatch('');
    }
  }

  function renderLot(lot: ExpiryLot) {
    const isExpired = lot.expiry_status === 'expired';
    const disabled = loading || Boolean(savingBatch) || lot.on_hold || lot.available_quantity < 1;
    const markdown = calculateCostSafeMarkdown(lot.product?.price ?? null, lot.product?.cost_price ?? null);
    return (
      <article key={lot.id} className="grid gap-5 border-t border-slate-100 p-5 lg:grid-cols-[1.2fr_0.8fr]">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-black">{lot.product?.name || `Product ${lot.product_id}`}</h3>
            <span className={`rounded-full px-2.5 py-1 text-xs font-black ${isExpired
              ? 'bg-rose-100 text-rose-800'
              : lot.expiry_status === 'expires_today'
                ? 'bg-amber-100 text-amber-900'
                : 'bg-orange-50 text-orange-800'}`}>
              {isExpired ? 'Expired' : lot.expiry_status === 'expires_today' ? 'Expires today' : 'Approaching expiry'}
            </span>
            {lot.on_hold && <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-700">On hold</span>}
          </div>
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
            <div><dt className="text-xs font-bold uppercase text-slate-500">Lot</dt><dd className="font-semibold">{lot.lot_code}</dd></div>
            <div><dt className="text-xs font-bold uppercase text-slate-500">Expiry</dt><dd className="font-semibold">{displayDate(lot.expiry_at)}</dd></div>
            <div><dt className="text-xs font-bold uppercase text-slate-500">In lot</dt><dd className="font-semibold">{lot.on_hand_quantity} units</dd></div>
            <div><dt className="text-xs font-bold uppercase text-slate-500">Available</dt><dd className="font-semibold">{lot.available_quantity} units</dd></div>
            <div><dt className="text-xs font-bold uppercase text-slate-500">Product stock</dt><dd className="font-semibold">{lot.product_available_quantity} units</dd></div>
            {lot.product?.cost_price != null && <div><dt className="text-xs font-bold uppercase text-slate-500">Recorded unit cost</dt><dd className="font-semibold">KES {Number(lot.product.cost_price).toLocaleString('en-KE')}</dd></div>}
            {lot.supplier_name && <div><dt className="text-xs font-bold uppercase text-slate-500">Supplier</dt><dd className="font-semibold">{lot.supplier_name}</dd></div>}
          </dl>
          {lot.on_hold && <p className="text-xs text-slate-600">This lot has an active hold. Release it through the existing order workflow before recording a write-off or markdown suggestion.</p>}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <form onSubmit={event => void recordAction(event, lot, 'markdown_suggestion')} className="space-y-2 rounded-xl bg-slate-50 p-3">
            <h4 className="text-sm font-black">Markdown suggestion</h4>
            <label className="grid gap-1 text-xs font-bold text-slate-600">Suggested discount (%)
              <input required name="markdownPercent" type="number" min="0.01" max={markdown?.maximumMarkdownPercent ?? 0} step="0.01" defaultValue={markdown?.markdownPercent ?? ''} disabled={disabled || isExpired || !markdown} className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-sm text-slate-900" />
            </label>
            {markdown
              ? <p className="text-[11px] leading-4 text-slate-600">Suggested price: KES {markdown.suggestedPrice.toLocaleString('en-KE')} (cost floor KES {Number(lot.product?.cost_price).toLocaleString('en-KE')}). Maximum safe discount: {markdown.maximumMarkdownPercent}%.</p>
              : <p className="text-[11px] leading-4 text-amber-800">A safe markdown is unavailable: current selling price or recorded unit cost is missing, invalid, or leaves no room above cost.</p>}
            <label className="grid gap-1 text-xs font-bold text-slate-600">Reason
              <input required name="reason" minLength={5} maxLength={500} placeholder="e.g. Clear stock before expiry" disabled={disabled || isExpired} className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-sm text-slate-900" />
            </label>
            <button disabled={disabled || isExpired || !markdown} className="h-9 rounded-lg bg-amber-600 px-3 text-xs font-black text-white disabled:opacity-40">Save suggestion</button>
            <p className="text-[11px] leading-4 text-slate-500">Advisory only. The server rejects suggestions below recorded unit cost; this does not change catalog or customer order prices.</p>
          </form>
          <form onSubmit={event => void recordAction(event, lot, 'write_off')} className="space-y-2 rounded-xl bg-rose-50 p-3">
            <h4 className="text-sm font-black">Record waste / write-off</h4>
            <label className="grid gap-1 text-xs font-bold text-slate-600">Quantity
              <input required name="quantity" type="number" min="1" max={lot.available_quantity} step="1" disabled={disabled} className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-sm text-slate-900" />
            </label>
            <label className="grid gap-1 text-xs font-bold text-slate-600">Reason
              <input required name="reason" minLength={5} maxLength={500} placeholder="e.g. Expired and unfit for sale" disabled={disabled} className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-sm text-slate-900" />
            </label>
            <button disabled={disabled} className="h-9 rounded-lg bg-rose-700 px-3 text-xs font-black text-white disabled:opacity-40">Write off stock</button>
            <p className="text-[11px] leading-4 text-slate-500">Appends a negative “wasted” movement and audit record; it cannot exceed available lot stock.</p>
          </form>
        </div>
      </article>
    );
  }

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 text-slate-950 sm:px-8">
      <div className="mx-auto max-w-6xl space-y-7">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.2em] text-emerald-700">Merchant inventory</p>
            <h1 className="mt-2 text-3xl font-black">Expiry & waste</h1>
            <p className="mt-2 max-w-2xl text-sm text-slate-600">Track expiring lots, record markdown ideas, and write off waste while preserving the full stock movement history.</p>
          </div>
          <nav className="flex flex-wrap gap-2">
            <Link href="/merchant/network" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold">Inventory & orders</Link>
            <Link href="/merchant/operations" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold">Operations</Link>
          </nav>
        </header>

        {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}</p>}
        {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">{notice}</p>}

        {loading ? <p className="rounded-2xl bg-white p-6 text-sm text-slate-500">Loading expiry lots…</p>
          : locations.length === 0 ? <section className="rounded-2xl bg-white p-8 text-slate-600">No approved business location is linked to this account.</section>
            : (
              <>
                <section className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-5 sm:grid-cols-[1fr_auto] sm:items-end">
                  <label className="grid gap-2 text-sm font-bold">Business location
                    <select value={applicationId} onChange={event => void changeLocation(event.target.value)} className="h-11 rounded-lg border border-slate-300 px-3">
                      {locations.map(location => <option key={location.id} value={location.id}>{location.trading_name || location.business_name}</option>)}
                    </select>
                  </label>
                  <label className="grid gap-2 text-sm font-bold">Approaching-expiry window
                    <select value={windowDays} onChange={event => void changeWindow(Number(event.target.value))} className="h-11 rounded-lg border border-slate-300 px-3">
                      {[7, 14, 30, 60, 90].map(days => <option key={days} value={days}>{days} days</option>)}
                    </select>
                  </label>
                  <p className="text-xs text-slate-500 sm:col-span-2">Today: {displayDate(localToday())}. Expired lots are listed separately regardless of the selected upcoming window.</p>
                </section>

                <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
                  <div className="flex items-center justify-between gap-3 px-5 py-4">
                    <div><h2 className="font-black">Approaching expiry</h2><p className="text-xs text-slate-500">Includes lots expiring today and within {windowDays} days.</p></div>
                    <span className="rounded-full bg-amber-100 px-3 py-1 text-sm font-black text-amber-900">{approachingLots.length}</span>
                  </div>
                  {approachingLots.length ? approachingLots.map(renderLot) : <p className="border-t border-slate-100 px-5 py-8 text-sm text-slate-500">No in-stock lots approaching expiry in this window.</p>}
                </section>

                <section className="overflow-hidden rounded-2xl border border-rose-200 bg-white">
                  <div className="flex items-center justify-between gap-3 px-5 py-4">
                    <div><h2 className="font-black text-rose-800">Expired stock</h2><p className="text-xs text-slate-500">Expired lots remain visible until stock is accounted for.</p></div>
                    <span className="rounded-full bg-rose-100 px-3 py-1 text-sm font-black text-rose-900">{expiredLots.length}</span>
                  </div>
                  {expiredLots.length ? expiredLots.map(renderLot) : <p className="border-t border-slate-100 px-5 py-8 text-sm text-slate-500">No expired stock remains on these lots.</p>}
                </section>

                <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
                  <h2 className="px-5 py-4 font-black">Recent expiry audit</h2>
                  {actions.length ? <div className="divide-y divide-slate-100">
                    {actions.slice(0, 30).map(action => (
                      <article key={action.id} className="grid gap-1 px-5 py-3 text-sm sm:grid-cols-[150px_1fr_auto] sm:items-center">
                        <time className="text-xs font-semibold text-slate-500">{displayTime(action.created_at)}</time>
                        <p><strong>{action.action_type === 'write_off' ? `${action.quantity} units written off` : `${action.markdown_percent}% markdown suggested`}</strong> · {action.reason}</p>
                        <span className="text-xs text-slate-500">{action.actor}</span>
                      </article>
                    ))}
                  </div> : <p className="border-t border-slate-100 px-5 py-8 text-sm text-slate-500">No expiry actions recorded yet.</p>}
                </section>
              </>
            )}
      </div>
    </main>
  );
}
