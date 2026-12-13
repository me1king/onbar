'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { marketSupabase } from '@/lib/marketSupabaseClient';

type Buyer = {
  id: string;
  business_name: string;
  contact_name: string;
  contact_email: string;
  status: 'pending' | 'approved' | 'declined';
  created_at: string;
};
type Variant = { id: string; size: string | null; color: string | null; price_minor: number; active: boolean };
type Product = { id: string; name: string; variants: Variant[] };
type PriceItem = { product_id: string; variant_id: string; price_minor: number; minimum_order_quantity: number };
type PriceList = { id: string; buyer_account_id: string; status: string; items: PriceItem[] };
type QuoteItem = {
  product_name: string;
  variant_label: string | null;
  requested_quantity: number;
  minimum_order_quantity: number;
  private_price_minor: number;
};
type QuoteRequest = {
  id: string;
  buyer_account_id: string;
  buyer_note: string | null;
  status: string;
  merchant_response: string | null;
  created_at: string;
  buyer: { business_name: string; contact_name: string; contact_email: string };
  items: QuoteItem[];
};
type WholesaleData = {
  merchant: { slug: string };
  buyers: Buyer[];
  products: Product[];
  priceLists: PriceList[];
  quoteRequests: QuoteRequest[];
  auditEvents: Array<{ id: string; action: string; actor_email: string | null; created_at: string }>;
};

const money = (minor: number) => new Intl.NumberFormat('en-KE', {
  style: 'currency',
  currency: 'KES',
  maximumFractionDigits: 2
}).format(Number(minor) / 100);

export default function MerchantWholesalePage() {
  const [token, setToken] = useState('');
  const [data, setData] = useState<WholesaleData | null>(null);
  const [buyerId, setBuyerId] = useState('');
  const [prices, setPrices] = useState<Record<string, { price: string; minimum: string }>>({});
  const [responses, setResponses] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async (accessToken: string) => {
    const response = await fetch('/api/merchant/wholesale', {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store'
    });
    const result = await response.json() as WholesaleData & { error?: string };
    if (!response.ok) throw new Error(result.error || 'Could not load wholesale buyer accounts.');
    setData(result);
    setBuyerId(current => result.buyers.some(buyer => buyer.id === current)
      ? current
      : result.buyers.find(buyer => buyer.status === 'approved')?.id || '');
  }, []);

  useEffect(() => {
    let active = true;
    async function initialize() {
      try {
        if (!marketSupabase) throw new Error('Midnight Market sign-in is not configured.');
        const { data: { session }, error: sessionError } = await marketSupabase.auth.getSession();
        if (sessionError) throw sessionError;
        if (!session?.access_token) throw new Error('Sign in to your approved Midnight Market merchant account.');
        if (active) setToken(session.access_token);
        await load(session.access_token);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not load wholesale buyer accounts.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void initialize();
    return () => { active = false; };
  }, [load]);

  const selectedBuyer = useMemo(() => data?.buyers.find(buyer => buyer.id === buyerId), [data, buyerId]);
  const selectedList = useMemo(
    () => data?.priceLists.find(list => list.buyer_account_id === buyerId),
    [data, buyerId]
  );
  const variants = useMemo(() => (data?.products || []).flatMap(product =>
    product.variants.filter(variant => variant.active).map(variant => ({ product, variant }))
  ), [data]);

  useEffect(() => {
    if (!selectedBuyer || selectedBuyer.status !== 'approved') {
      setPrices({});
      return;
    }
    const next: Record<string, { price: string; minimum: string }> = {};
    for (const item of selectedList?.items || []) {
      next[item.variant_id] = {
        price: (Number(item.price_minor) / 100).toFixed(2),
        minimum: String(item.minimum_order_quantity)
      };
    }
    setPrices(next);
  }, [selectedBuyer, selectedList]);

  async function post(payload: Record<string, unknown>, successMessage: string) {
    if (!token) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/merchant/wholesale', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Could not update wholesale buyer workflow.');
      await load(token);
      setNotice(successMessage);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update wholesale buyer workflow.');
    } finally {
      setSaving(false);
    }
  }

  function savePriceList() {
    if (!buyerId) return;
    const items = variants.flatMap(({ product, variant }) => {
      const entry = prices[variant.id];
      if (!entry?.price.trim()) return [];
      const priceMinor = Math.round(Number(entry.price) * 100);
      return [{
        productId: product.id,
        variantId: variant.id,
        priceMinor,
        minimumOrderQuantity: Number(entry.minimum)
      }];
    });
    void post({ action: 'save-price-list', buyerAccountId: buyerId, items }, 'Private price list saved for this buyer.');
  }

  function respondToQuote(quote: QuoteRequest, decision: 'respond' | 'decline') {
    void post({
      action: 'respond-to-quote',
      requestId: quote.id,
      decision,
      response: responses[quote.id] || ''
    }, decision === 'respond' ? 'Quote response sent.' : 'Quote request declined.');
  }

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 text-slate-950 sm:px-8">
      <div className="mx-auto max-w-6xl space-y-7">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.2em] text-emerald-700">Midnight Market · wholesale</p>
            <h1 className="mt-2 text-3xl font-black">Business buyers</h1>
            <p className="mt-2 max-w-2xl text-sm text-slate-600">Review buyer access, publish private prices and minimum order quantities, and respond to quote requests.</p>
          </div>
          <nav className="flex flex-wrap gap-2">
            <Link href="/merchant/network" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold">Merchant Studio</Link>
            <Link href="/market/wholesale" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold">Buyer request page</Link>
            {data && <Link href={`/market/store/${encodeURIComponent(data.merchant.slug)}`} className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-900">Public storefront + QR</Link>}
          </nav>
        </header>
        {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}</p>}
        {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">{notice}</p>}
        {loading ? <section className="rounded-2xl bg-white p-6 text-slate-600">Loading wholesale accounts…</section>
          : !data ? <section className="rounded-2xl bg-white p-6 text-slate-600">Sign in to continue.</section>
            : (
              <>
                <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6">
                  <div>
                    <h2 className="text-xl font-black">Buyer access requests</h2>
                    <p className="mt-1 text-sm text-slate-600">Buyers sign in with a verified email and must be approved before they can view a private list or request a quote.</p>
                  </div>
                  {data.buyers.length === 0 ? <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">No buyer requests yet. Share <Link className="font-bold text-emerald-800 underline" href={`/market/wholesale?merchant=${encodeURIComponent(data.merchant.slug)}`}>your wholesale buyer page</Link>.</p>
                    : <div className="space-y-3">
                      {data.buyers.map(buyer => (
                        <article key={buyer.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 p-4">
                          <div className="min-w-[220px] flex-1">
                            <h3 className="font-black">{buyer.business_name}</h3>
                            <p className="text-sm text-slate-600">{buyer.contact_name} · {buyer.contact_email}</p>
                            <p className="mt-1 text-xs capitalize text-slate-500">{buyer.status} · requested {new Date(buyer.created_at).toLocaleDateString()}</p>
                          </div>
                          {buyer.status === 'pending' && <>
                            <button disabled={saving} onClick={() => void post({ action: 'review-buyer', buyerAccountId: buyer.id, decision: 'approve' }, 'Buyer account approved.')}
                              className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-black text-white disabled:opacity-50">Approve buyer</button>
                            <button disabled={saving} onClick={() => void post({ action: 'review-buyer', buyerAccountId: buyer.id, decision: 'decline' }, 'Buyer account declined.')}
                              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-bold disabled:opacity-50">Decline</button>
                          </>}
                        </article>
                      ))}
                    </div>}
                </section>

                {data.buyers.some(buyer => buyer.status === 'approved') && (
                  <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-6">
                    <div>
                      <h2 className="text-xl font-black">Buyer-specific price list</h2>
                      <p className="mt-1 text-sm text-slate-600">Only the selected approved buyer sees these prices and order minimums. Prices are private list prices in KES, not credit or payment terms.</p>
                    </div>
                    <label className="grid max-w-xl gap-2 text-sm font-bold">Approved buyer
                      <select value={buyerId} onChange={event => setBuyerId(event.target.value)} className="h-11 rounded-lg border border-slate-300 bg-white px-3">
                        {data.buyers.filter(buyer => buyer.status === 'approved').map(buyer =>
                          <option key={buyer.id} value={buyer.id}>{buyer.business_name} — {buyer.contact_email}</option>
                        )}
                      </select>
                    </label>
                    {selectedBuyer?.status === 'approved' && (
                      <>
                        <div className="overflow-x-auto rounded-xl border border-slate-200">
                          <table className="w-full min-w-[700px] text-left text-sm">
                            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                              <tr><th className="p-3">Product</th><th className="p-3">Variant</th><th className="p-3">Private price (KES)</th><th className="p-3">Minimum quantity</th></tr>
                            </thead>
                            <tbody>
                              {variants.map(({ product, variant }) => {
                                const variantLabel = [variant.size, variant.color].filter(Boolean).join(' / ') || 'Standard';
                                const current = prices[variant.id] || { price: '', minimum: '1' };
                                return <tr key={variant.id} className="border-t border-slate-100">
                                  <td className="p-3 font-bold">{product.name}</td>
                                  <td className="p-3 text-slate-600">{variantLabel}</td>
                                  <td className="p-3"><input type="number" min="0.01" step="0.01" value={current.price}
                                    onChange={event => setPrices(state => ({ ...state, [variant.id]: { ...current, price: event.target.value } }))}
                                    aria-label={`${product.name} private price`} placeholder="Not listed" className="h-10 w-36 rounded-lg border border-slate-300 px-2" /></td>
                                  <td className="p-3"><input type="number" min="1" max="100000" step="1" value={current.minimum}
                                    onChange={event => setPrices(state => ({ ...state, [variant.id]: { ...current, minimum: event.target.value } }))}
                                    aria-label={`${product.name} minimum quantity`} className="h-10 w-28 rounded-lg border border-slate-300 px-2" /></td>
                                </tr>;
                              })}
                              {variants.length === 0 && <tr><td colSpan={4} className="p-4 text-slate-600">Publish a product in Midnight Market before adding it to a private list.</td></tr>}
                            </tbody>
                          </table>
                        </div>
                        <button disabled={saving || variants.length === 0} onClick={savePriceList}
                          className="rounded-xl bg-emerald-700 px-5 py-3 font-black text-white disabled:opacity-50">Save private price list</button>
                      </>
                    )}
                  </section>
                )}

                <section className="space-y-4">
                  <div>
                    <h2 className="text-xl font-black">Quote requests</h2>
                    <p className="mt-1 text-sm text-slate-600">Quote messages are informational. This workflow does not place an order or set payment/credit terms.</p>
                  </div>
                  {data.quoteRequests.length === 0 ? <p className="rounded-2xl bg-white p-6 text-sm text-slate-600">No quote requests yet.</p>
                    : data.quoteRequests.map(quote => (
                      <article key={quote.id} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div><h3 className="text-lg font-black">{quote.buyer.business_name}</h3>
                            <p className="text-sm text-slate-600">{quote.buyer.contact_name} · {quote.buyer.contact_email}</p>
                            <p className="mt-1 text-xs text-slate-500">{new Date(quote.created_at).toLocaleString()}</p></div>
                          <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold capitalize">{quote.status}</span>
                        </div>
                        <ul className="space-y-1 text-sm">
                          {quote.items.map((item, index) => <li key={`${quote.id}-${index}`} className="text-slate-700">
                            {item.requested_quantity} × {item.product_name}{item.variant_label ? ` (${item.variant_label})` : ''}
                            <span className="ml-2 text-xs text-slate-500">MOQ {item.minimum_order_quantity} · list price {money(Number(item.private_price_minor))}/unit</span>
                          </li>)}
                        </ul>
                        {quote.buyer_note && <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-600">Buyer note: {quote.buyer_note}</p>}
                        {quote.merchant_response && <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">Your response: {quote.merchant_response}</p>}
                        {quote.status === 'submitted' && (
                          <div className="space-y-3">
                            <textarea maxLength={1000} value={responses[quote.id] || ''} onChange={event => setResponses(state => ({ ...state, [quote.id]: event.target.value }))}
                              placeholder="Provide availability, a clarifying question, or an indicative quote response. Do not include unsupported credit/payment terms."
                              className="min-h-24 w-full rounded-lg border border-slate-300 p-3 text-sm" />
                            <div className="flex flex-wrap gap-2">
                              <button disabled={saving || !(responses[quote.id] || '').trim()} onClick={() => respondToQuote(quote, 'respond')}
                                className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-black text-white disabled:opacity-50">Send response</button>
                              <button disabled={saving} onClick={() => respondToQuote(quote, 'decline')}
                                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-bold disabled:opacity-50">Decline request</button>
                            </div>
                          </div>
                        )}
                      </article>
                    ))}
                </section>
                <details className="rounded-2xl border border-slate-200 bg-white p-5">
                  <summary className="cursor-pointer font-black">Recent wholesale audit events ({data.auditEvents.length})</summary>
                  <ul className="mt-3 space-y-2 text-xs text-slate-600">
                    {data.auditEvents.map(event => <li key={event.id}>{new Date(event.created_at).toLocaleString()} · {event.action.replaceAll('_', ' ')} · {event.actor_email || 'account user'}</li>)}
                    {data.auditEvents.length === 0 && <li>No account changes recorded yet.</li>}
                  </ul>
                </details>
              </>
            )}
      </div>
    </main>
  );
}
