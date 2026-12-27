'use client';

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, ArrowLeft, BarChart3, Boxes, CircleDollarSign, ClipboardCheck, Download, FileWarning, PackageCheck, ReceiptText, Truck } from 'lucide-react';
import { merchantSupabase } from '@/lib/merchantSupabaseClient';

type Location = { id: string; business_name: string; trading_name: string | null };
type DaySales = {
  date: string;
  deliveredItemValueKsh: number;
  verifiedOnlineItemValueKsh: number;
  unverifiedCollectionItemValueKsh: number;
  deliveredOrders: number;
  verifiedOnlineOrders: number;
  unverifiedCollectionOrders: number;
  grossProfit?: {
    revenueKsh: number;
    knownCostKsh: number;
    grossProfitKsh: number | null;
    costedUnits: number;
    missingCostUnits: number;
    costCoveragePercent: number | null;
  };
};
type Snapshot = {
  date: string;
  profitAnalytics: boolean;
  selectedDay: DaySales;
  salesByDay: DaySales[];
  popularProducts: Array<{
    productId: number;
    name: string;
    deliveredItemValueKsh: number;
    quantity: number;
    grossProfit?: DaySales['grossProfit'];
  }>;
  stockCheckCount: number;
  lastStockCheckAt: string | null;
  stockAdjustmentCount: number;
  stockAdjustmentUnits: number;
  unresolvedIssueCount: number;
};
type Closeout = {
  id: string;
  closeout_date: string;
  delivered_item_value_ksh: number;
  cash_collected_ksh: number;
  mpesa_collected_ksh: number;
  refunds_ksh: number;
  fees_ksh: number;
  collection_gap_ksh: number;
  notes: string | null;
  submitted_at: string;
  updated_at: string;
};
type Performance = {
  windows?: { 7?: { score: number | null; grade: string | null; delivered: number; acceptanceRate: number | null; onTimePercent: number | null } };
  error?: string;
};
type DeliveryReliability = {
  windowDays: number;
  ordersReviewed: number;
  trackedEtaCount: number;
  missingEtaCount: number;
  lateDeliveries: number;
  completedWithEta: number;
  onTimePercent: number | null;
  handoffsRecorded: number;
  averageHandoffWaitMinutes: number | null;
  delayedHandoffs: number;
  attentionOrders: Array<{
    orderId: number;
    status: string;
    etaState: 'late' | 'on_time' | 'unknown';
    handoffWaitMinutes: number | null;
    handoffState: 'handed_off' | 'waiting' | 'not_recorded';
    needsAttention: boolean;
  }>;
};

const localToday = () => new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
const money = (amount: number) => new Intl.NumberFormat('en-KE', {
  style: 'currency',
  currency: 'KES',
  maximumFractionDigits: 2
}).format(Number(amount) || 0);
const displayDate = (date: string) => new Date(`${date}T00:00:00+03:00`).toLocaleDateString('en-KE', {
  weekday: 'short',
  day: 'numeric',
  month: 'short'
});
const amountInput = (value: unknown) => Number(value || 0).toFixed(2);

export default function MerchantInsightsPage() {
  const [token, setToken] = useState('');
  const [locations, setLocations] = useState<Location[]>([]);
  const [applicationId, setApplicationId] = useState('');
  const [date, setDate] = useState(localToday());
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [closeout, setCloseout] = useState<Closeout | null>(null);
  const [performance, setPerformance] = useState<Performance | null>(null);
  const [deliveryReliability, setDeliveryReliability] = useState<DeliveryReliability | null>(null);
  const [deliveryReliabilityError, setDeliveryReliabilityError] = useState('');
  const [form, setForm] = useState({ cashCollectedKsh: '0.00', mpesaCollectedKsh: '0.00', refundsKsh: '0.00', feesKsh: '0.00', notes: '' });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const loadSnapshot = useCallback(async (accessToken: string, selectedApplicationId = '', selectedDate = localToday()) => {
    const query = new URLSearchParams({ date: selectedDate });
    if (selectedApplicationId) query.set('applicationId', selectedApplicationId);
    const response = await fetch(`/api/merchant/closeout?${query}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store'
    });
    const result = await response.json() as {
      locations?: Location[];
      selectedLocation?: Location;
      snapshot?: Snapshot;
      closeout?: Closeout | null;
      error?: string;
    };
    if (!response.ok) throw new Error(result.error || 'Could not load merchant closeout.');
    const nextLocations = result.locations || [];
    setLocations(nextLocations);
    const nextId = result.selectedLocation?.id || selectedApplicationId || nextLocations[0]?.id || '';
    setApplicationId(current => current && nextLocations.some(location => location.id === current) ? current : nextId);
    setSnapshot(result.snapshot || null);
    setCloseout(result.closeout || null);
    if (result.closeout) {
      setForm({
        cashCollectedKsh: amountInput(result.closeout.cash_collected_ksh),
        mpesaCollectedKsh: amountInput(result.closeout.mpesa_collected_ksh),
        refundsKsh: amountInput(result.closeout.refunds_ksh),
        feesKsh: amountInput(result.closeout.fees_ksh),
        notes: result.closeout.notes || ''
      });
    } else {
      setForm({ cashCollectedKsh: '0.00', mpesaCollectedKsh: '0.00', refundsKsh: '0.00', feesKsh: '0.00', notes: '' });
    }
    if (nextId && selectedDate === localToday()) {
      const scoreResponse = await fetch(`/api/merchant/scorecard?applicationId=${encodeURIComponent(nextId)}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: 'no-store'
      });
      const score = await scoreResponse.json() as Performance;
      setPerformance(scoreResponse.ok ? score : null);
    } else {
      setPerformance(null);
    }
    if (nextId) {
      const reliabilityResponse = await fetch(`/api/merchant/delivery-reliability?applicationId=${encodeURIComponent(nextId)}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: 'no-store'
      });
      const reliability = await reliabilityResponse.json() as { summary?: DeliveryReliability; error?: string };
      setDeliveryReliability(reliabilityResponse.ok ? reliability.summary || null : null);
      setDeliveryReliabilityError(reliabilityResponse.ok ? '' : reliability.error || 'Delivery reliability records could not be loaded.');
    } else {
      setDeliveryReliability(null);
      setDeliveryReliabilityError('');
    }
  }, []);

  useEffect(() => {
    let active = true;
    async function initialize() {
      try {
        if (!merchantSupabase) throw new Error('Merchant sign-in is not configured.');
        const { data: { session }, error: sessionError } = await merchantSupabase.auth.getSession();
        if (sessionError) throw sessionError;
        if (!session?.access_token) throw new Error('Sign in with the verified owner account linked to an approved merchant location.');
        if (active) setToken(session.access_token);
        await loadSnapshot(session.access_token);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not load merchant insights.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void initialize();
    return () => { active = false; };
  }, [loadSnapshot]);

  useEffect(() => {
    if (!token || !applicationId) return;
    setLoading(true);
    setError('');
    void loadSnapshot(token, applicationId, date)
      .catch(cause => setError(cause instanceof Error ? cause.message : 'Could not refresh merchant insights.'))
      .finally(() => setLoading(false));
  }, [applicationId, date, loadSnapshot, token]);

  const maxSales = useMemo(() => Math.max(1, ...(snapshot?.salesByDay || []).map(day => day.deliveredItemValueKsh)), [snapshot]);
  const gap = snapshot
    ? snapshot.selectedDay.deliveredItemValueKsh
      - Number(form.refundsKsh || 0)
      - Number(form.cashCollectedKsh || 0)
      - Number(form.mpesaCollectedKsh || 0)
    : 0;

  function exportSalesCsv() {
    if (!snapshot) return;
    const escape = (value: string | number | null) => `"${String(value ?? '').replaceAll('"', '""')}"`;
    const rows = [
      ['Date', 'Delivered sales KES', 'Delivered orders', ...(snapshot.profitAnalytics ? ['Gross profit KES', 'Cost coverage %', 'Units missing cost'] : [])]
        .map(escape).join(','),
      ...snapshot.salesByDay.map(day => [
        day.date,
        day.deliveredItemValueKsh.toFixed(2),
        day.deliveredOrders,
        ...(snapshot.profitAnalytics ? [
          day.grossProfit?.grossProfitKsh === null || day.grossProfit?.grossProfitKsh === undefined
            ? 'Incomplete cost data'
            : day.grossProfit.grossProfitKsh.toFixed(2),
          day.grossProfit?.costCoveragePercent ?? '',
          day.grossProfit?.missingCostUnits ?? ''
        ] : [])
      ].map(escape).join(','))
    ];
    const blob = new Blob([`\uFEFF${rows.join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `merchant-sales-${applicationId}-${date}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  async function submitCloseout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !applicationId || !snapshot) return;
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/merchant/closeout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          applicationId,
          date,
          ...form,
          cashCollectedKsh: Number(form.cashCollectedKsh),
          mpesaCollectedKsh: Number(form.mpesaCollectedKsh),
          refundsKsh: Number(form.refundsKsh),
          feesKsh: Number(form.feesKsh)
        })
      });
      const result = await response.json() as { closeout?: Closeout; error?: string };
      if (!response.ok || !result.closeout) throw new Error(result.error || 'Could not save this closeout.');
      setCloseout(result.closeout);
      try {
        await loadSnapshot(token, applicationId, date);
      } catch {
        setError('Closeout saved, but the latest order snapshot could not be refreshed.');
        return;
      }
      setMessage('Daily closeout saved. You can update it later; changes are kept in the audit history.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save this closeout.');
    } finally {
      setSaving(false);
    }
  }

  const cards = snapshot ? [
    { title: 'Delivered item value', value: money(snapshot.selectedDay.deliveredItemValueKsh), detail: `${snapshot.selectedDay.deliveredOrders} delivered orders`, icon: CircleDollarSign },
    { title: 'Verified online payments', value: money(snapshot.selectedDay.verifiedOnlineItemValueKsh), detail: `${snapshot.selectedDay.verifiedOnlineOrders} orders with payment verification`, icon: ReceiptText },
    { title: 'Delivered without online verification', value: money(snapshot.selectedDay.unverifiedCollectionItemValueKsh), detail: `${snapshot.selectedDay.unverifiedCollectionOrders} delivered orders without online payment verification`, icon: PackageCheck }
  ] : [];

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8 text-slate-950 sm:px-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <Link href="/merchant/network" className="mb-3 inline-flex items-center gap-2 text-sm font-bold text-emerald-800 hover:underline"><ArrowLeft size={16} /> Partner workspace</Link>
            <p className="text-xs font-black uppercase tracking-[0.2em] text-emerald-700">Merchant operations</p>
            <h1 className="mt-2 text-3xl font-black">Daily closeout & weekly scorecard</h1>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">Compare delivered item records with your cash, M-Pesa, refunds, and fees. This operational check is not a provider settlement statement or verified merchant payout.</p>
          </div>
          <nav className="flex flex-wrap gap-2">
            <Link href="/merchant/network?section=inventory" className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold">Stock counts</Link>
            <Link href="/merchant/network?section=incidents" className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold">Order issues</Link>
            <Link href="/merchant/expenses" className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold">Expenses</Link>
            <Link href="/merchant/support" className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold">Support & status</Link>
          </nav>
        </header>

        {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}</p>}
        {message && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">{message}</p>}
        {loading ? <p className="rounded-2xl bg-white p-6 text-sm text-slate-500">Loading merchant records…</p>
          : locations.length === 0 ? <p className="rounded-2xl bg-white p-8 text-slate-600">No approved business location is linked to this owner account.</p>
            : snapshot && (
              <>
                <section className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-5 sm:grid-cols-2">
                  <label className="grid gap-2 text-sm font-bold">Business location
                    <select value={applicationId} onChange={event => setApplicationId(event.target.value)} className="h-11 rounded-lg border border-slate-300 bg-white px-3">
                      {locations.map(location => <option key={location.id} value={location.id}>{location.trading_name || location.business_name}</option>)}
                    </select>
                  </label>
                  <label className="grid gap-2 text-sm font-bold">Closeout date
                    <input type="date" max={localToday()} value={date} onChange={event => setDate(event.target.value)} className="h-11 rounded-lg border border-slate-300 bg-white px-3" />
                  </label>
                </section>

                <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5">
                  <div className="flex items-start gap-3">
                    <Truck className="mt-0.5 shrink-0 text-emerald-700" size={22} />
                    <div>
                      <h2 className="text-lg font-black">Delivery reliability · last 30 days</h2>
                      <p className="mt-1 text-xs leading-5 text-slate-500">Late status uses a recorded delivery ETA and delivered time, or an active delivery past its ETA. Handoff wait is measured from “ready” to “handed to rider”; waits over 15 minutes are highlighted for review.</p>
                    </div>
                  </div>
                  {deliveryReliabilityError
                    ? <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{deliveryReliabilityError}</p>
                    : deliveryReliability && (
                      <>
                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                          <article className="rounded-xl bg-slate-50 p-4"><p className="text-2xl font-black">{deliveryReliability.lateDeliveries}</p><p className="text-xs font-bold">Late or overdue deliveries</p></article>
                          <article className="rounded-xl bg-slate-50 p-4"><p className="text-2xl font-black">{deliveryReliability.onTimePercent === null ? '—' : `${deliveryReliability.onTimePercent}%`}</p><p className="text-xs font-bold">On-time completed deliveries</p><p className="mt-1 text-[11px] text-slate-500">{deliveryReliability.completedWithEta} completed with usable ETA and delivery time</p></article>
                          <article className="rounded-xl bg-slate-50 p-4"><p className="text-2xl font-black">{deliveryReliability.averageHandoffWaitMinutes === null ? '—' : `${deliveryReliability.averageHandoffWaitMinutes} min`}</p><p className="text-xs font-bold">Average recorded handoff wait</p><p className="mt-1 text-[11px] text-slate-500">{deliveryReliability.handoffsRecorded} measurable handoffs</p></article>
                          <article className="rounded-xl bg-slate-50 p-4"><p className="text-2xl font-black">{deliveryReliability.delayedHandoffs}</p><p className="text-xs font-bold">Handoffs over 15 minutes</p><p className="mt-1 text-[11px] text-slate-500">{deliveryReliability.missingEtaCount} records without enough ETA/timing data</p></article>
                        </div>
                        {deliveryReliability.attentionOrders.length > 0
                          ? <div className="overflow-x-auto rounded-xl border border-amber-200">
                            <table className="w-full min-w-[560px] text-left text-xs">
                              <thead className="bg-amber-50 text-amber-950"><tr><th className="p-3">Order</th><th className="p-3">Status</th><th className="p-3">Delivery ETA</th><th className="p-3">Ready-to-handoff</th></tr></thead>
                              <tbody>{deliveryReliability.attentionOrders.map(order => <tr key={order.orderId} className="border-t border-slate-100">
                                <td className="p-3 font-black">#{order.orderId}</td>
                                <td className="p-3">{order.status}</td>
                                <td className="p-3">{order.etaState === 'late' ? 'Late / past ETA' : order.etaState === 'on_time' ? 'Within ETA' : 'Not enough data'}</td>
                                <td className="p-3">{order.handoffWaitMinutes === null ? 'Not recorded' : `${order.handoffWaitMinutes} min${order.handoffState === 'waiting' ? ' · awaiting rider' : ''}`}</td>
                              </tr>)}</tbody>
                            </table>
                          </div>
                          : <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">{deliveryReliability.ordersReviewed ? 'No late deliveries or handoff waits currently need review.' : 'No merchant fulfillment events were recorded in this 30-day window.'}</p>}
                      </>
                    )}
                </section>

                <section className="grid gap-4 md:grid-cols-3">
                  {cards.map(card => <article key={card.title} className="rounded-2xl border border-slate-200 bg-white p-5">
                    <card.icon size={20} className="text-emerald-700" />
                    <p className="mt-3 text-2xl font-black">{card.value}</p>
                    <p className="mt-1 text-sm font-bold">{card.title}</p>
                    <p className="mt-1 text-xs text-slate-500">{card.detail}</p>
                  </article>)}
                  {snapshot.profitAnalytics && (
                    <article className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5">
                      <CircleDollarSign size={20} className="text-emerald-700" />
                      <p className="mt-3 text-2xl font-black">
                        {snapshot.selectedDay.grossProfit?.grossProfitKsh === null
                          || snapshot.selectedDay.grossProfit?.grossProfitKsh === undefined
                          ? 'Incomplete costs'
                          : money(snapshot.selectedDay.grossProfit.grossProfitKsh)}
                      </p>
                      <p className="mt-1 text-sm font-bold">Gross profit · recorded product costs</p>
                      <p className="mt-1 text-xs text-slate-600">
                        {snapshot.selectedDay.grossProfit?.missingCostUnits
                          ? `${snapshot.selectedDay.grossProfit.missingCostUnits} sold unit(s) lack recorded cost; total profit is withheld.`
                          : snapshot.selectedDay.grossProfit?.costCoveragePercent === null
                            ? 'No costed delivered sales for this date.'
                            : `${snapshot.selectedDay.grossProfit?.costCoveragePercent ?? 0}% of delivered units have recorded cost.`}
                      </p>
                    </article>
                  )}
                </section>

                <div className="grid gap-5 lg:grid-cols-[1.15fr_.85fr]">
                  <form onSubmit={submitCloseout} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5">
                    <div className="flex items-start gap-3">
                      <ClipboardCheck className="mt-0.5 shrink-0 text-emerald-700" size={22} />
                      <div><h2 className="text-lg font-black">{closeout ? 'Update daily closeout' : 'Record daily closeout'}</h2><p className="mt-1 text-xs leading-5 text-slate-500">Cash and M-Pesa are merchant-entered totals after refunds. The sales baseline uses delivered items traced to this location.</p></div>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {[
                        ['cashCollectedKsh', 'Cash collected (net of refunds)'],
                        ['mpesaCollectedKsh', 'M-Pesa collected (net of refunds)'],
                        ['refundsKsh', 'Refunds recorded'],
                        ['feesKsh', 'Fees recorded']
                      ].map(([key, label]) => <label key={key} className="grid gap-1.5 text-sm font-bold">{label}
                        <input required min="0" max="100000000" step="0.01" type="number" value={form[key as keyof typeof form]} onChange={event => setForm(current => ({ ...current, [key]: event.target.value }))} className="h-11 rounded-lg border border-slate-300 px-3" />
                      </label>)}
                    </div>
                    <label className="grid gap-1.5 text-sm font-bold">Notes (optional)
                      <textarea maxLength={500} rows={3} value={form.notes} onChange={event => setForm(current => ({ ...current, notes: event.target.value }))} className="rounded-lg border border-slate-300 p-3" />
                    </label>
                    <div className={`rounded-xl p-4 text-sm ${Math.abs(gap) > 0.01 ? 'border border-amber-200 bg-amber-50 text-amber-950' : 'border border-emerald-200 bg-emerald-50 text-emerald-950'}`}>
                      <p className="font-black">Collection check: {money(gap)}</p>
                      <p className="mt-1 text-xs leading-5">Delivered item value minus entered refunds, cash, and M-Pesa. Fees are shown separately. A difference is a prompt to review records, not evidence of a payout shortfall.</p>
                      <p className="mt-2 text-xs font-bold">Entered collections after fees: {money(Number(form.cashCollectedKsh || 0) + Number(form.mpesaCollectedKsh || 0) - Number(form.feesKsh || 0))}</p>
                    </div>
                    <button disabled={saving} type="submit" className="min-h-11 rounded-xl bg-emerald-700 px-5 py-3 text-sm font-black text-white disabled:opacity-50">{saving ? 'Saving…' : closeout ? 'Update closeout' : 'Save closeout'}</button>
                    {closeout && <p className="text-xs text-slate-500">Last saved {new Date(closeout.updated_at).toLocaleString('en-KE')}. Changes are retained in the audit history.</p>}
                  </form>

                  <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3"><BarChart3 className="text-emerald-700" size={22} /><div><h2 className="text-lg font-black">Weekly scorecard</h2><p className="text-xs text-slate-500">Seven days ending {displayDate(date)}</p></div></div>
                      <button type="button" onClick={exportSalesCsv} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700"><Download size={15} /> Export sales CSV</button>
                    </div>
                    <div className="space-y-3">
                      {snapshot.salesByDay.map(day => <div key={day.date} className="grid grid-cols-[76px_1fr_auto] items-center gap-2 text-xs">
                        <span className="text-slate-600">{displayDate(day.date)}</span>
                        <div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-emerald-600" style={{ width: `${Math.min(100, day.deliveredItemValueKsh / maxSales * 100)}%` }} /></div>
                        <span className="font-bold">{money(day.deliveredItemValueKsh)}</span>
                      </div>)}
                    </div>
                    {performance?.windows?.[7]?.score !== undefined && performance.windows[7].score !== null
                      ? <p className="rounded-xl bg-slate-50 p-3 text-sm"><strong>Current rolling 7-day vendor score:</strong> {performance.windows[7].score}/100 {performance.windows[7].grade ? `· ${performance.windows[7].grade}` : ''}</p>
                      : <p className="rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-600">{date === localToday() ? 'No vendor performance score is available for this location yet; no score is invented when records are missing.' : 'The vendor score endpoint provides a current rolling week, so it is hidden for historical closeout dates.'}</p>}
                  </section>
                </div>

                <section className="grid gap-4 md:grid-cols-3">
                  <article className="rounded-2xl border border-slate-200 bg-white p-5">
                    <Boxes className="text-emerald-700" size={21} />
                    <h3 className="mt-3 font-black">Stock checks</h3>
                    <p className="mt-1 text-2xl font-black">{snapshot.stockCheckCount}</p>
                    <p className="text-xs text-slate-500">Confirmed checks in this seven-day window{snapshot.lastStockCheckAt ? ` · last ${new Date(snapshot.lastStockCheckAt).toLocaleDateString('en-KE')}` : ''}</p>
                    <p className="mt-2 text-xs leading-5 text-slate-500">{snapshot.stockAdjustmentCount} count adjustments totalling {snapshot.stockAdjustmentUnits} units. This is an adjustment indicator, not a verified stock-accuracy percentage.</p>
                  </article>
                  <article className="rounded-2xl border border-slate-200 bg-white p-5">
                    <PackageCheck className="text-emerald-700" size={21} />
                    <h3 className="mt-3 font-black">Top products</h3>
                    {snapshot.popularProducts.length
                      ? <ol className="mt-2 space-y-3">{snapshot.popularProducts.slice(0, 3).map((product, index) => <li key={product.productId} className="flex items-start justify-between gap-2 text-sm"><span>{index + 1}. {product.name}{snapshot.profitAnalytics && <span className="block text-xs text-slate-500">{product.grossProfit?.grossProfitKsh === null || product.grossProfit?.grossProfitKsh === undefined ? 'Cost incomplete' : `Gross profit ${money(product.grossProfit.grossProfitKsh)}`}</span>}</span><strong>{money(product.deliveredItemValueKsh)}</strong></li>)}</ol>
                      : <p className="mt-2 text-xs text-slate-500">No traced delivered items in the selected week.</p>}
                    <p className="mt-2 text-xs text-slate-500">Ranked by recorded delivered item value.</p>
                  </article>
                  <article className="rounded-2xl border border-slate-200 bg-white p-5">
                    {snapshot.unresolvedIssueCount ? <FileWarning className="text-amber-700" size={21} /> : <AlertTriangle className="text-emerald-700" size={21} />}
                    <h3 className="mt-3 font-black">Open order issues</h3>
                    <p className="mt-1 text-2xl font-black">{snapshot.unresolvedIssueCount}</p>
                    <p className="text-xs text-slate-500">Reports awaiting resolution across this location</p>
                    <Link href="/merchant/network?section=incidents" className="mt-3 inline-block text-xs font-black text-emerald-800 hover:underline">Review issue reports</Link>
                  </article>
                </section>

                <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs leading-5 text-amber-950"><strong>Data limitations:</strong> Delivered item values come from the merchant stock trace and order-item prices. Gross profit uses only recorded order-item unit costs and is hidden when any sold units lack cost data; it excludes operating expenses, tax, platform fees, and payout reconciliation. Orders without online payment verification are shown separately; they are not assumed to be cash-on-delivery or paid. Cash, M-Pesa, refunds, and fees are entered by the owner; they are not independently checked against Safaricom, PayHero, a bank, or OnBar payouts.</p>
              </>
            )}
      </div>
    </main>
  );
}
