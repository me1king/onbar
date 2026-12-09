'use client';

import { FormEvent, useEffect, useState } from 'react';

type RequestedItem = { name: string; quantity: number; unit: string };
type QuoteDetails = {
  supplierName: string;
  status: string;
  procurementStatus: string;
  title: string;
  items: RequestedItem[];
  quoteItems: Array<{ name: string; quantity: number; unit: string; unit_price_ksh: number }> | null;
  quotedTotalKsh: number | null;
  expectedDeliveryOn: string | null;
  supplierNote: string | null;
  invoiceReference: string | null;
  invoiceTotalKsh: number | null;
  error?: string;
};

const money = (amount: number) => new Intl.NumberFormat('en-KE', {
  style: 'currency',
  currency: 'KES',
  maximumFractionDigits: 2
}).format(amount);

export default function SupplierQuotePage({ params }: { params: Promise<{ token: string }> }) {
  const [token, setToken] = useState('');
  const [details, setDetails] = useState<QuoteDetails | null>(null);
  const [prices, setPrices] = useState<string[]>([]);
  const [deliveryDate, setDeliveryDate] = useState('');
  const [note, setNote] = useState('');
  const [invoiceReference, setInvoiceReference] = useState('');
  const [invoiceTotal, setInvoiceTotal] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function load(accessToken: string) {
    const response = await fetch(`/api/supplier/merchant-quote?token=${encodeURIComponent(accessToken)}`, { cache: 'no-store' });
    const result = await response.json() as QuoteDetails;
    if (!response.ok) throw new Error(result.error || 'Could not load this supplier request.');
    setDetails(result);
    setPrices(result.items.map((item, index) => {
      const existing = result.quoteItems?.[index];
      return existing ? String(existing.unit_price_ksh) : '';
    }));
    setDeliveryDate(result.expectedDeliveryOn || '');
    setNote(result.supplierNote || '');
    setInvoiceReference(result.invoiceReference || '');
    setInvoiceTotal(result.invoiceTotalKsh == null ? '' : String(result.invoiceTotalKsh));
  }

  useEffect(() => {
    let active = true;
    void params.then(({ token: inviteToken }) => {
      if (!active) return;
      setToken(inviteToken);
      void load(inviteToken).catch(cause => {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not load this supplier request.');
      }).finally(() => {
        if (active) setLoading(false);
      });
    });
    return () => { active = false; };
  }, [params]);

  async function submit(action: string, extra: Record<string, unknown> = {}) {
    if (!token) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/supplier/merchant-quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, action, ...extra })
      });
      const result = await response.json() as { status?: string; error?: string };
      if (!response.ok) throw new Error(result.error || 'Could not save your response.');
      await load(token);
      setNotice(action === 'submit-quote' ? 'Your quote has been sent to the merchant.'
        : action === 'record-invoice' ? 'Invoice details recorded.'
          : `Order updated: ${(result.status || 'saved').replaceAll('_', ' ')}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save your response.');
    } finally {
      setSaving(false);
    }
  }

  function submitQuote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit('submit-quote', { unitPrices: prices, expectedDeliveryOn: deliveryDate, note });
  }

  const stateLabel = (details?.status || '').replaceAll('_', ' ');

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 text-slate-950 sm:px-8">
      <div className="mx-auto max-w-3xl space-y-6">
        <header>
          <p className="text-xs font-black uppercase tracking-[0.2em] text-emerald-700">Online Bar supplier portal</p>
          <h1 className="mt-2 text-3xl font-black">Supplier request</h1>
          <p className="mt-2 text-sm text-slate-600">Respond using this private invitation link. Do not forward it.</p>
        </header>
        {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}</p>}
        {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">{notice}</p>}
        {loading ? <section className="rounded-2xl bg-white p-6 text-slate-600">Loading request…</section>
          : details ? (
            <>
              <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-bold text-emerald-800">{details.supplierName}</p>
                    <h2 className="mt-1 text-xl font-black">{details.title}</h2>
                  </div>
                  <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold capitalize">{stateLabel || 'invited'}</span>
                </div>
                <div className="divide-y divide-slate-100">
                  {details.items.map((item, index) => (
                    <div key={`${item.name}-${index}`} className="flex flex-wrap justify-between gap-2 py-3 text-sm">
                      <span className="font-semibold">{item.name}</span>
                      <span className="text-slate-600">{item.quantity} {item.unit}</span>
                    </div>
                  ))}
                </div>
              </section>

              {details.status === 'invited' && details.procurementStatus === 'open' && (
                <form onSubmit={submitQuote} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6">
                  <h2 className="text-lg font-black">Submit your quote</h2>
                  {details.items.map((item, index) => (
                    <label key={`${item.name}-${index}`} className="grid gap-1 text-sm font-bold">
                      {item.name} · {item.quantity} {item.unit} · unit price (KES)
                      <input type="number" min="0" max="100000000" step="0.01" required value={prices[index] || ''}
                        onChange={event => setPrices(current => current.map((price, itemIndex) => itemIndex === index ? event.target.value : price))}
                        className="h-11 rounded-lg border border-slate-300 px-3" />
                    </label>
                  ))}
                  <label className="grid gap-1 text-sm font-bold">Expected delivery date
                    <input type="date" required value={deliveryDate} onChange={event => setDeliveryDate(event.target.value)}
                      className="h-11 rounded-lg border border-slate-300 px-3" />
                  </label>
                  <label className="grid gap-1 text-sm font-bold">Note (optional)
                    <textarea maxLength={1000} value={note} onChange={event => setNote(event.target.value)}
                      className="min-h-24 rounded-lg border border-slate-300 p-3" />
                  </label>
                  <div className="flex flex-wrap gap-3">
                    <button disabled={saving} className="rounded-xl bg-emerald-700 px-5 py-3 font-black text-white disabled:opacity-50">
                      {saving ? 'Sending…' : 'Submit quote'}
                    </button>
                    <button type="button" disabled={saving} onClick={() => void submit('decline')}
                      className="rounded-xl border border-slate-300 px-5 py-3 font-bold disabled:opacity-50">Decline invitation</button>
                  </div>
                </form>
              )}

              {details.status === 'quoted' && (
                <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6">
                  <h2 className="font-black">Quote submitted</h2>
                  <p className="mt-2 text-sm">Total: {money(Number(details.quotedTotalKsh))} · expected delivery {details.expectedDeliveryOn}</p>
                  <p className="mt-2 text-xs text-slate-600">The merchant is reviewing supplier quotes. No order has been awarded yet.</p>
                </section>
              )}

              {details.status === 'awarded' && (
                <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-emerald-200 bg-white p-6">
                  <div><h2 className="font-black">The merchant selected your quote</h2><p className="mt-1 text-sm text-slate-600">Confirm acceptance to continue.</p></div>
                  <div className="flex gap-2">
                    <button disabled={saving} onClick={() => void submit('accept')} className="rounded-xl bg-emerald-700 px-4 py-3 font-black text-white disabled:opacity-50">Accept order</button>
                    <button disabled={saving} onClick={() => void submit('decline')} className="rounded-xl border border-slate-300 px-4 py-3 font-bold disabled:opacity-50">Decline</button>
                  </div>
                </section>
              )}

              {details.status === 'accepted' && (
                <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-white p-6">
                  <div><h2 className="font-black">Order accepted</h2><p className="mt-1 text-sm text-slate-600">Mark the order in transit when dispatched.</p></div>
                  <button disabled={saving} onClick={() => void submit('mark-in-transit')} className="rounded-xl bg-emerald-700 px-4 py-3 font-black text-white disabled:opacity-50">Mark in transit</button>
                </section>
              )}

              {['accepted', 'in_transit', 'received'].includes(details.status) && (
                <form onSubmit={event => { event.preventDefault(); void submit('record-invoice', { invoiceReference, invoiceTotalKsh: invoiceTotal }); }}
                  className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-6 sm:grid-cols-2">
                  <h2 className="sm:col-span-2 text-lg font-black">Invoice record</h2>
                  <label className="grid gap-1 text-sm font-bold">Invoice reference
                    <input maxLength={120} required value={invoiceReference} onChange={event => setInvoiceReference(event.target.value)}
                      className="h-11 rounded-lg border border-slate-300 px-3" />
                  </label>
                  <label className="grid gap-1 text-sm font-bold">Invoice total (KES)
                    <input type="number" min="0" max="1000000000" step="0.01" required value={invoiceTotal} onChange={event => setInvoiceTotal(event.target.value)}
                      className="h-11 rounded-lg border border-slate-300 px-3" />
                  </label>
                  <button disabled={saving} className="rounded-xl border border-slate-300 px-5 py-3 font-bold disabled:opacity-50 sm:col-span-2">
                    {saving ? 'Saving…' : details.invoiceReference ? 'Update invoice record' : 'Record invoice'}
                  </button>
                </form>
              )}

              {details.status === 'in_transit' && (
                <p className="rounded-2xl bg-amber-50 p-5 text-sm text-amber-900">The merchant will confirm receipt after delivery.</p>
              )}
              {details.status === 'received' && (
                <section className="rounded-2xl bg-emerald-50 p-5 text-sm text-emerald-900">
                  Received by the merchant. Invoice: {details.invoiceReference || 'not recorded'}.
                </section>
              )}
            </>
          ) : null}
      </div>
    </main>
  );
}
