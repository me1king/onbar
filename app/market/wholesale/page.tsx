'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { marketSupabase } from '@/lib/marketSupabaseClient';

type BuyerAccount = {
  id: string;
  business_name: string;
  contact_name: string;
  contact_email: string;
  status: 'pending' | 'approved' | 'declined';
};
type PriceItem = {
  id: string;
  product_id: string;
  variant_id: string;
  price_minor: number;
  minimum_order_quantity: number;
  product: { name: string; slug: string; status: string };
  variant: { size: string | null; color: string | null; active: boolean };
};
type QuoteRequest = {
  id: string;
  buyer_note: string | null;
  status: string;
  merchant_response: string | null;
  created_at: string;
  responded_at: string | null;
  items: Array<{
    product_name: string;
    variant_label: string | null;
    requested_quantity: number;
    minimum_order_quantity: number;
    private_price_minor: number;
  }>;
};
type BuyerData = {
  merchant: { id: string; name: string; slug: string };
  buyerAccount: BuyerAccount | null;
  priceList: { id: string; status: string; updated_at: string; items: PriceItem[] } | null;
  quoteRequests: QuoteRequest[];
};

const money = (minor: number) => new Intl.NumberFormat('en-KE', {
  style: 'currency',
  currency: 'KES',
  maximumFractionDigits: 2
}).format(Number(minor) / 100);

export default function WholesaleBuyerPage() {
  const [token, setToken] = useState('');
  const [merchantSlug, setMerchantSlug] = useState('');
  const [data, setData] = useState<BuyerData | null>(null);
  const [contactName, setContactName] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async (accessToken: string, slug: string) => {
    const normalized = slug.trim().toLowerCase();
    if (!normalized) {
      setData(null);
      return;
    }
    const response = await fetch(`/api/market/wholesale?merchant=${encodeURIComponent(normalized)}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store'
    });
    const result = await response.json() as BuyerData & { error?: string };
    if (!response.ok) throw new Error(result.error || 'Could not load this merchant.');
    setData(result);
    setQuantities({});
  }, []);

  useEffect(() => {
    let active = true;
    async function initialize() {
      try {
        if (!marketSupabase) throw new Error('Midnight Market sign-in is not configured.');
        const { data: { session }, error: sessionError } = await marketSupabase.auth.getSession();
        if (sessionError) throw sessionError;
        if (!session?.access_token) throw new Error('Sign in with a verified email to request wholesale access.');
        if (active) setToken(session.access_token);
        const slug = new URLSearchParams(window.location.search).get('merchant') || '';
        if (active) setMerchantSlug(slug);
        if (slug.trim()) await load(session.access_token, slug);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not load wholesale buyer access.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void initialize();
    return () => { active = false; };
  }, [load]);

  const listedItems = useMemo(() => data?.priceList?.items || [], [data]);

  async function lookupMerchant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) return;
    setLoading(true);
    setError('');
    setNotice('');
    try {
      await load(token, merchantSlug);
      window.history.replaceState(null, '', `/market/wholesale?merchant=${encodeURIComponent(merchantSlug.trim().toLowerCase())}`);
    } catch (cause) {
      setData(null);
      setError(cause instanceof Error ? cause.message : 'Could not find that merchant.');
    } finally {
      setLoading(false);
    }
  }

  async function post(payload: Record<string, unknown>, successMessage: string) {
    if (!token) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/market/wholesale', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Could not submit wholesale request.');
      await load(token, merchantSlug);
      setNotice(successMessage);
      if (payload.action === 'request-quote') {
        setQuantities({});
        setNote('');
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not submit wholesale request.');
    } finally {
      setSaving(false);
    }
  }

  function submitQuote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data?.buyerAccount) return;
    const items = listedItems.flatMap(item => {
      const quantity = Number(quantities[item.variant_id] || 0);
      return quantity > 0 ? [{ productId: item.product_id, variantId: item.variant_id, quantity }] : [];
    });
    void post({
      action: 'request-quote',
      buyerAccountId: data.buyerAccount.id,
      items,
      note
    }, 'Quote request sent to the merchant.');
  }

  return (
    <main className="min-h-screen bg-slate-950 px-4 py-10 text-white sm:px-8">
      <div className="mx-auto max-w-5xl space-y-7">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.2em] text-amber-300">Midnight Market · wholesale</p>
            <h1 className="mt-2 text-3xl font-black">Business buyer access</h1>
            <p className="mt-2 max-w-2xl text-sm text-slate-300">Request access to a merchant’s private catalogue, then send a quote request for eligible quantities.</p>
          </div>
          <Link href="/market" className="rounded-xl border border-white/15 px-4 py-3 text-sm font-bold">Browse Midnight Market</Link>
        </header>
        {error && <p role="alert" className="rounded-xl border border-rose-400/40 bg-rose-950/60 p-4 text-sm text-rose-100">{error}</p>}
        {notice && <p role="status" className="rounded-xl border border-emerald-400/40 bg-emerald-950/60 p-4 text-sm text-emerald-100">{notice}</p>}
        <form onSubmit={lookupMerchant} className="flex flex-wrap items-end gap-3 rounded-2xl border border-white/10 bg-white/5 p-5">
          <label className="grid min-w-[260px] flex-1 gap-2 text-sm font-bold">Merchant link or slug
            <input required value={merchantSlug} onChange={event => setMerchantSlug(event.target.value)}
              placeholder="merchant-name" className="h-11 rounded-lg border border-white/15 bg-slate-900 px-3 text-white" />
          </label>
          <button disabled={loading} className="h-11 rounded-lg bg-amber-300 px-5 font-black text-slate-950 disabled:opacity-50">Find merchant</button>
        </form>

        {loading ? <section className="rounded-2xl border border-white/10 bg-white/5 p-6 text-slate-300">Loading wholesale access…</section>
          : data && (
            <section className="space-y-5 rounded-2xl border border-white/10 bg-white/5 p-6">
              <div>
                <p className="text-xs font-bold uppercase tracking-widest text-amber-300">Merchant</p>
                <h2 className="mt-1 text-2xl font-black">{data.merchant.name}</h2>
                <p className="text-sm text-slate-300">Private buyer link: {data.merchant.slug}</p>
              </div>
              {!data.buyerAccount && (
                <div className="space-y-4 rounded-xl border border-white/10 bg-slate-900/60 p-5">
                  <div><h3 className="text-lg font-black">Request a buyer account</h3>
                    <p className="mt-1 text-sm text-slate-300">The merchant must approve your business before its private prices are visible.</p></div>
                  <label className="grid gap-1 text-sm font-bold">Business name
                    <input required minLength={2} maxLength={160} value={businessName} onChange={event => setBusinessName(event.target.value)}
                      className="h-11 rounded-lg border border-white/15 bg-slate-950 px-3" />
                  </label>
                  <label className="grid gap-1 text-sm font-bold">Contact name
                    <input required minLength={2} maxLength={160} value={contactName} onChange={event => setContactName(event.target.value)}
                      className="h-11 rounded-lg border border-white/15 bg-slate-950 px-3" />
                  </label>
                  <button disabled={saving} onClick={() => void post({
                    action: 'request-access',
                    merchantSlug: data.merchant.slug,
                    businessName,
                    contactName
                  }, 'Buyer access request sent for merchant approval.')}
                    className="rounded-lg bg-amber-300 px-5 py-3 font-black text-slate-950 disabled:opacity-50">Request access</button>
                </div>
              )}
              {data.buyerAccount?.status === 'pending' && <p className="rounded-xl border border-amber-300/30 bg-amber-300/10 p-4 text-sm text-amber-100">Your request for <strong>{data.buyerAccount.business_name}</strong> is awaiting merchant approval.</p>}
              {data.buyerAccount?.status === 'declined' && <p className="rounded-xl border border-rose-300/30 bg-rose-300/10 p-4 text-sm text-rose-100">This merchant declined the buyer access request. Contact the merchant directly if your business details need correction.</p>}
              {data.buyerAccount?.status === 'approved' && (
                <>
                  {!data.priceList && <p className="rounded-xl border border-white/10 bg-slate-900/60 p-4 text-sm text-slate-300">Your account is approved. The merchant has not published a private price list yet.</p>}
                  {data.priceList && (
                    <form onSubmit={submitQuote} className="space-y-5">
                      <div>
                        <h3 className="text-xl font-black">Private price list</h3>
                        <p className="mt-1 text-xs text-slate-400">Prices are for your approved account only. Minimum quantities apply; all quote requests require merchant confirmation.</p>
                      </div>
                      <div className="space-y-3">
                        {listedItems.map(item => {
                          const variantLabel = [item.variant.size, item.variant.color].filter(Boolean).join(' / ');
                          return <div key={item.id} className="grid gap-3 rounded-xl border border-white/10 bg-slate-900/60 p-4 sm:grid-cols-[1fr_auto_150px] sm:items-center">
                            <div><h4 className="font-black">{item.product.name}</h4>
                              <p className="text-xs text-slate-400">{variantLabel || 'Standard'} · minimum {item.minimum_order_quantity}</p></div>
                            <strong className="text-amber-200">{money(Number(item.price_minor))} / unit</strong>
                            <label className="grid gap-1 text-xs font-bold text-slate-300">Requested quantity
                              <input type="number" min={item.minimum_order_quantity} max="100000" step="1"
                                value={quantities[item.variant_id] || ''}
                                onChange={event => setQuantities(current => ({ ...current, [item.variant_id]: event.target.value }))}
                                placeholder={`Min ${item.minimum_order_quantity}`}
                                className="h-10 rounded-lg border border-white/15 bg-slate-950 px-3 text-sm text-white" />
                            </label>
                          </div>;
                        })}
                        {listedItems.length === 0 && <p className="rounded-xl bg-slate-900/60 p-4 text-sm text-slate-300">The private list is currently empty.</p>}
                      </div>
                      <label className="grid gap-1 text-sm font-bold">Note to merchant (optional)
                        <textarea maxLength={1000} value={note} onChange={event => setNote(event.target.value)}
                          placeholder="Share delivery or availability questions. Do not include payment/credit instructions."
                          className="min-h-20 rounded-lg border border-white/15 bg-slate-950 p-3" />
                      </label>
                      <button disabled={saving || listedItems.length === 0 || !listedItems.some(item => Number(quantities[item.variant_id]) > 0)}
                        className="rounded-lg bg-amber-300 px-5 py-3 font-black text-slate-950 disabled:opacity-50">Request a quote</button>
                    </form>
                  )}
                  <p className="rounded-xl border border-white/10 bg-slate-900/60 p-4 text-xs leading-5 text-slate-300">
                    A quote request is not an order, purchase commitment, payment, or credit agreement. No payment or credit terms are offered through this feature.
                  </p>
                </>
              )}
            </section>
          )}

        {data?.quoteRequests && data.quoteRequests.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-xl font-black">Your quote requests</h2>
            {data.quoteRequests.map(quote => (
              <article key={quote.id} className="space-y-3 rounded-2xl border border-white/10 bg-white/5 p-5">
                <div className="flex justify-between gap-3"><strong>{new Date(quote.created_at).toLocaleString()}</strong><span className="text-xs capitalize text-slate-300">{quote.status}</span></div>
                <ul className="space-y-1 text-sm text-slate-300">
                  {quote.items.map((item, index) => <li key={`${quote.id}-${index}`}>{item.requested_quantity} × {item.product_name}{item.variant_label ? ` (${item.variant_label})` : ''} · {money(Number(item.private_price_minor))}/unit</li>)}
                </ul>
                {quote.buyer_note && <p className="text-sm text-slate-400">Your note: {quote.buyer_note}</p>}
                {quote.merchant_response && <p className="rounded-lg bg-emerald-950/60 p-3 text-sm text-emerald-100">Merchant response: {quote.merchant_response}</p>}
              </article>
            ))}
          </section>
        )}
      </div>
    </main>
  );
}
