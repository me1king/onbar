'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { BarChart3, Loader2, Send } from 'lucide-react';

type InsightProduct = {
  id: string;
  name: string;
  variants: Array<{ id: string; price_minor: number }>;
};

type ProductInterestOffer = {
  id: string;
  title: string;
  message: string;
  offer_code: string | null;
  expires_at: string;
  status: 'draft' | 'published' | 'expired';
  recipient_count: number | null;
  targetProduct: { name: string; slug: string };
};

type InsightSnapshot = {
  periodDays: number;
  suppressedForPrivacy: boolean;
  eligibleCustomers: number | null;
  visits: number | null;
  averageActiveTimeMs: number | null;
  averageScrollPercent: number | null;
  viewedPriceRangeMinor: { minimum: number; maximum: number } | null;
  topProducts: Array<{
    productId: string;
    name: string;
    visits: number;
    customers: number;
    averageActiveTimeMs: number | null;
    averageScrollPercent: number | null;
    viewedPriceRangeMinor: { minimum: number; maximum: number };
  }>;
  topCategories: Array<{ categoryId: string; name: string; visits: number; customers: number }>;
};

type InsightsResponse = {
  snapshot?: InsightSnapshot;
  products?: InsightProduct[];
  offers?: ProductInterestOffer[];
  error?: string;
};

function formatPrice(minor: number) {
  return new Intl.NumberFormat('en-KE', {
    style: 'currency',
    currency: 'KES',
    maximumFractionDigits: 0
  }).format(minor / 100);
}

function defaultExpiry() {
  return new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 16);
}

export default function MerchantMarketInsightsPanel({ accessToken }: { accessToken: string }) {
  const [snapshot, setSnapshot] = useState<InsightSnapshot | null>(null);
  const [products, setProducts] = useState<InsightProduct[]>([]);
  const [offers, setOffers] = useState<ProductInterestOffer[]>([]);
  const [productId, setProductId] = useState('');
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [offerCode, setOfferCode] = useState('');
  const [expiresAt, setExpiresAt] = useState(defaultExpiry);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadInsights = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/merchant/market-insights', {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: 'no-store'
      });
      const result = await response.json() as InsightsResponse;
      if (!response.ok || !result.snapshot) throw new Error(result.error || 'Could not load customer product insights.');
      setSnapshot(result.snapshot);
      setProducts(result.products || []);
      setOffers(result.offers || []);
      setProductId(current => current || result.products?.[0]?.id || '');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load customer product insights.');
    } finally {
      setLoading(false);
    }
  }, [accessToken]);

  useEffect(() => {
    void loadInsights();
  }, [loadInsights]);

  async function submitOffer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setWorking(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/merchant/market-insights', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          action: 'create-offer',
          productId,
          title,
          message,
          offerCode,
          expiresAt: new Date(expiresAt).toISOString()
        })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Could not save this offer.');
      setTitle('');
      setMessage('');
      setOfferCode('');
      setExpiresAt(defaultExpiry());
      setNotice('Draft saved. Publish it when ready; the system will send only to eligible customers who opted in.');
      await loadInsights();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save this offer.');
    } finally {
      setWorking(false);
    }
  }

  async function publishOffer(offerId: string) {
    setWorking(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/merchant/market-insights', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ action: 'publish-offer', offerId })
      });
      const result = await response.json() as { error?: string; recipientCount?: number; message?: string };
      if (!response.ok) throw new Error(result.error || 'Could not publish this offer.');
      setNotice(`${result.message || 'Offer published.'} Sent to ${result.recipientCount || 0} eligible customers.`);
      await loadInsights();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not publish this offer.');
    } finally {
      setWorking(false);
    }
  }

  return (
    <section className="rounded-[2rem] border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
      <div className="flex items-start gap-3">
        <div className="rounded-2xl bg-primary/10 p-3 text-primary"><BarChart3 size={20} /></div>
        <div>
          <div className="mm-eyebrow">Customer insights</div>
          <h2 className="text-xl font-semibold">Product interest & relevant offers</h2>
          <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-600">
            See consented, aggregate product views, scroll depth, time on product pages and viewed price ranges from the last 30 days. No customer names or individual browsing histories are shown. Cohorts smaller than five are hidden.
          </p>
        </div>
      </div>

      {loading && <div className="mm-state mt-5" role="status">Loading privacy-protected insights…</div>}
      {error && <div role="alert" className="mt-5 rounded-xl bg-rose-50 p-4 text-sm font-semibold text-rose-800">
        <p>{error}</p>
        {error.includes('active Multi-location subscription') && <a href="/merchant/billing" className="mt-2 inline-block font-bold underline">View merchant plans</a>}
      </div>}
      {notice && <p aria-live="polite" className="mt-5 rounded-xl bg-emerald-50 p-4 text-sm font-semibold text-emerald-800">{notice}</p>}

      {!loading && snapshot && (
        <>
          {snapshot.suppressedForPrivacy ? (
            <div className="mm-state mt-5" role="status">
              Not enough customers have opted in to show a report yet. At least five eligible customers are needed for every displayed cohort.
            </div>
          ) : (
            <>
              <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
                <div className="rounded-2xl border border-slate-200 p-4"><span className="mm-eyebrow">Eligible customers</span><strong className="mt-2 block text-2xl">{snapshot.eligibleCustomers}</strong></div>
                <div className="rounded-2xl border border-slate-200 p-4"><span className="mm-eyebrow">Product visits</span><strong className="mt-2 block text-2xl">{snapshot.visits}</strong></div>
                <div className="rounded-2xl border border-slate-200 p-4"><span className="mm-eyebrow">Average scroll depth</span><strong className="mt-2 block text-2xl">{snapshot.averageScrollPercent ?? 0}%</strong></div>
                <div className="rounded-2xl border border-slate-200 p-4"><span className="mm-eyebrow">Average active time</span><strong className="mt-2 block text-2xl">{Math.round((snapshot.averageActiveTimeMs || 0) / 1000)}s</strong></div>
              </div>
              {snapshot.viewedPriceRangeMinor && (
                <p className="mt-3 text-sm text-slate-600">
                  Viewed prices: {formatPrice(snapshot.viewedPriceRangeMinor.minimum)}–{formatPrice(snapshot.viewedPriceRangeMinor.maximum)}.
                </p>
              )}
              {snapshot.topProducts.length > 0 && (
                <div className="mt-5 overflow-x-auto rounded-2xl border border-slate-200">
                  <table className="w-full min-w-[640px] text-left text-sm">
                    <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                      <tr><th className="p-3">Product</th><th className="p-3">Customers</th><th className="p-3">Visits</th><th className="p-3">Avg. scroll</th><th className="p-3">Viewed prices</th></tr>
                    </thead>
                    <tbody>
                      {snapshot.topProducts.map(product => (
                        <tr key={product.productId} className="border-t border-slate-100">
                          <td className="p-3 font-semibold">{product.name}</td>
                          <td className="p-3">{product.customers}</td>
                          <td className="p-3">{product.visits}</td>
                          <td className="p-3">{product.averageScrollPercent ?? 0}%</td>
                          <td className="p-3">{formatPrice(product.viewedPriceRangeMinor.minimum)}–{formatPrice(product.viewedPriceRangeMinor.maximum)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {snapshot.topCategories.length > 0 && (
                <p className="mt-4 text-sm text-slate-600">
                  Most viewed categories: {snapshot.topCategories.map(category => `${category.name} (${category.customers})`).join(', ')}.
                </p>
              )}
            </>
          )}

          <div className="mt-7 border-t border-slate-100 pt-6">
            <h3 className="text-lg font-semibold">Create a relevant in-app offer</h3>
            <p className="mt-1 text-sm text-slate-600">
              Published offers go only to signed-in customers who consented to analytics, merchant personalization and promotional in-app notifications, and recently viewed this product or similar items in its category and price range.
            </p>
            <form onSubmit={event => void submitOffer(event)} className="mt-4 grid gap-3 md:grid-cols-2">
              <label className="grid gap-1 text-sm font-semibold text-slate-700 md:col-span-2">
                Product
                <select required value={productId} onChange={event => setProductId(event.target.value)} className="rounded-xl border border-slate-200 bg-white p-3">
                  <option value="">Choose an in-stock published product</option>
                  {products.map(product => <option key={product.id} value={product.id}>{product.name}</option>)}
                </select>
              </label>
              <label className="grid gap-1 text-sm font-semibold text-slate-700">
                Offer title
                <input required minLength={3} maxLength={120} value={title} onChange={event => setTitle(event.target.value)} className="rounded-xl border border-slate-200 p-3" />
              </label>
              <label className="grid gap-1 text-sm font-semibold text-slate-700">
                Offer code (optional)
                <input maxLength={40} value={offerCode} onChange={event => setOfferCode(event.target.value)} className="rounded-xl border border-slate-200 p-3" />
              </label>
              <label className="grid gap-1 text-sm font-semibold text-slate-700 md:col-span-2">
                Message
                <textarea required minLength={10} maxLength={500} rows={3} value={message} onChange={event => setMessage(event.target.value)} className="rounded-xl border border-slate-200 p-3" />
              </label>
              <label className="grid gap-1 text-sm font-semibold text-slate-700">
                Expires
                <input required type="datetime-local" value={expiresAt} onChange={event => setExpiresAt(event.target.value)} className="rounded-xl border border-slate-200 p-3" />
              </label>
              <div className="flex items-end">
                <button disabled={working || products.length === 0} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3 text-sm font-bold text-white disabled:opacity-50">
                  {working ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send size={16} />}
                  Save offer draft
                </button>
              </div>
            </form>
          </div>

          {offers.length > 0 && (
            <div className="mt-6 grid gap-3">
              {offers.map(offer => (
                <article key={offer.id} className="flex flex-col gap-3 rounded-2xl border border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h4 className="font-bold">{offer.title}</h4>
                    <p className="mt-1 text-sm text-slate-600">{offer.targetProduct.name} · {offer.status} · expires {new Date(offer.expires_at).toLocaleDateString()}</p>
                    {offer.status === 'published' && <p className="mt-1 text-xs text-slate-500">Sent to {offer.recipient_count} eligible customers</p>}
                  </div>
                  {offer.status === 'draft' && (
                    <button
                      type="button"
                      disabled={working}
                      onClick={() => void publishOffer(offer.id)}
                      className="rounded-xl border border-primary/30 px-4 py-2 text-sm font-bold text-primary disabled:opacity-50"
                    >
                      Publish to eligible customers
                    </button>
                  )}
                </article>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
