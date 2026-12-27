'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { merchantSupabase } from '@/lib/merchantSupabaseClient';

type Location = { id: string; name: string; approvedProductIds: number[] };
type Product = { id: number; name: string };
type Stock = { application_id: string; product_id: number; available_quantity: number };
type ControlRequest = {
  id: string;
  product_id: number;
  control_type: 'shared_price' | 'stock_target';
  proposed_value: number;
  status: 'pending' | 'approved' | 'rejected';
  created_at: string;
};
type Transfer = {
  id: string;
  source_application_id: string;
  destination_application_id: string;
  product_id: number;
  quantity: number;
  created_at: string;
};
type BusinessControl = {
  product_id: number;
  shared_price: number | null;
  stock_target: number | null;
  updated_at: string;
};
type Data = {
  locations?: Location[];
  products?: Product[];
  stock?: Stock[];
  requests?: ControlRequest[];
  transfers?: Transfer[];
  controls?: BusinessControl[];
  error?: string;
};

export default function MerchantBusinessControlsPage() {
  const [token, setToken] = useState('');
  const [data, setData] = useState<Data>({});
  const [sourceId, setSourceId] = useState('');
  const [destinationId, setDestinationId] = useState('');
  const [productId, setProductId] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [controlType, setControlType] = useState<'shared_price' | 'stock_target'>('shared_price');
  const [value, setValue] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async (accessToken: string) => {
    const response = await fetch('/api/merchant/business/controls', {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store'
    });
    const result = await response.json() as Data;
    if (!response.ok) throw new Error(result.error || 'Could not load business controls.');
    setData(result);
    setSourceId(current => current || result.locations?.[0]?.id || '');
    setDestinationId(current => current || result.locations?.[1]?.id || '');
  }, []);

  useEffect(() => {
    let active = true;
    async function initialize() {
      try {
        if (!merchantSupabase) throw new Error('Merchant sign-in is not configured.');
        const { data: { session }, error: sessionError } = await merchantSupabase.auth.getSession();
        if (sessionError) throw sessionError;
        if (!session?.access_token) throw new Error('Sign in with the verified business owner account.');
        if (active) setToken(session.access_token);
        await load(session.access_token);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not load business controls.');
      }
    }
    void initialize();
    return () => { active = false; };
  }, [load]);

  async function submit(action: 'transfer' | 'request-control', payload: Record<string, unknown>) {
    if (!token) return;
    setWorking(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/merchant/business/controls', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...payload })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Could not save this business action.');
      await load(token);
      setMessage(action === 'transfer'
        ? 'Stock transferred. Both branch movement ledgers and the transfer audit record are updated.'
        : 'Shared control request saved as pending. Explicitly approve or reject it below.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save this business action.');
    } finally {
      setWorking(false);
    }
  }

  async function review(requestId: string, decision: 'approve' | 'reject') {
    if (!token) return;
    setWorking(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/merchant/business/controls', {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId, decision })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Could not review this request.');
      await load(token);
      setMessage(decision === 'approve'
        ? 'Shared control approved and applied to currently approved branches. The global catalog price is unchanged.'
        : 'Shared control rejected.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not review this request.');
    } finally {
      setWorking(false);
    }
  }

  const locations = data.locations || [];
  const products = data.products || [];
  const chosenSource = locations.find(location => location.id === sourceId);
  const validProducts = products.filter(product => chosenSource?.approvedProductIds.includes(Number(product.id)));
  const productName = (id: number) => products.find(product => Number(product.id) === Number(id))?.name || `Product ${id}`;
  const locationName = (id: string) => locations.find(location => location.id === id)?.name || 'Branch';

  return (
    <main className="min-h-screen bg-[#080c0b] px-4 py-8 text-white sm:px-7">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.25em] text-emerald-300">Multi-location controls</p>
            <h1 className="mt-2 text-3xl font-black">Branch stock and shared controls</h1>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-white/60">Stock transfers are atomic and auditable. Approved shared prices and stock targets apply to the currently approved branches that offer the product.</p>
          </div>
          <Link href="/merchant/business" className="rounded-xl border border-white/15 px-4 py-3 text-sm font-bold">Business locations</Link>
        </header>

        {!token && !error && <p className="rounded-xl bg-white/5 p-4 text-sm text-white/60">Loading owner access…</p>}
        {error && <p role="alert" className="rounded-xl border border-rose-400/30 bg-rose-500/10 p-4 text-sm text-rose-200">{error}</p>}
        {message && <p role="status" className="rounded-xl border border-emerald-300/30 bg-emerald-300/5 p-4 text-sm text-emerald-100">{message}</p>}

        {!!token && (
          <>
            <section className="grid gap-5 lg:grid-cols-2">
              <form className="space-y-4 rounded-2xl border border-white/10 bg-white/5 p-5" onSubmit={event => {
                event.preventDefault();
                void submit('transfer', {
                  sourceApplicationId: sourceId,
                  destinationApplicationId: destinationId,
                  productId: Number(productId),
                  quantity: Number(quantity)
                });
              }}>
                <h2 className="text-lg font-black">Transfer stock between branches</h2>
                <label className="block text-xs font-bold text-white/60">Source branch
                  <select value={sourceId} onChange={event => { setSourceId(event.target.value); setProductId(''); }} required className="mt-2 w-full rounded-lg border border-white/15 bg-[#111715] p-3 text-sm text-white">
                    {locations.map(location => <option key={location.id} value={location.id}>{location.name}</option>)}
                  </select>
                </label>
                <label className="block text-xs font-bold text-white/60">Destination branch
                  <select value={destinationId} onChange={event => setDestinationId(event.target.value)} required className="mt-2 w-full rounded-lg border border-white/15 bg-[#111715] p-3 text-sm text-white">
                    {locations.filter(location => location.id !== sourceId).map(location => <option key={location.id} value={location.id}>{location.name}</option>)}
                  </select>
                </label>
                <label className="block text-xs font-bold text-white/60">Product (must be approved at both branches)
                  <select value={productId} onChange={event => setProductId(event.target.value)} required className="mt-2 w-full rounded-lg border border-white/15 bg-[#111715] p-3 text-sm text-white">
                    <option value="">Select a product</option>
                    {validProducts.map(product => <option key={product.id} value={product.id}>{product.name}</option>)}
                  </select>
                </label>
                <label className="block text-xs font-bold text-white/60">Quantity
                  <input type="number" min="1" max="1000000" step="1" value={quantity} onChange={event => setQuantity(event.target.value)} required className="mt-2 w-full rounded-lg border border-white/15 bg-[#111715] p-3 text-sm text-white" />
                </label>
                <button disabled={working || locations.length < 2} className="rounded-lg bg-emerald-400 px-4 py-3 text-sm font-black text-[#08100c] disabled:opacity-50">{working ? 'Saving…' : 'Transfer stock'}</button>
              </form>

              <form className="space-y-4 rounded-2xl border border-white/10 bg-white/5 p-5" onSubmit={event => {
                event.preventDefault();
                void submit('request-control', {
                  controlType,
                  productId: Number(productId),
                  value: Number(value)
                });
              }}>
                <h2 className="text-lg font-black">Propose shared business control</h2>
                <p className="text-xs leading-5 text-white/55">Approval updates the merchant offer or stock-alert target at currently approved branches; it does not change the global product catalog price. Later-added branches need their own approval.</p>
                <label className="block text-xs font-bold text-white/60">Control type
                  <select value={controlType} onChange={event => setControlType(event.target.value as 'shared_price' | 'stock_target')} className="mt-2 w-full rounded-lg border border-white/15 bg-[#111715] p-3 text-sm text-white">
                    <option value="shared_price">Shared price (KES)</option>
                    <option value="stock_target">Shared stock target (units)</option>
                  </select>
                </label>
                <label className="block text-xs font-bold text-white/60">Approved product
                  <select value={productId} onChange={event => setProductId(event.target.value)} required className="mt-2 w-full rounded-lg border border-white/15 bg-[#111715] p-3 text-sm text-white">
                    <option value="">Select a product</option>
                    {products.map(product => <option key={product.id} value={product.id}>{product.name}</option>)}
                  </select>
                </label>
                <label className="block text-xs font-bold text-white/60">{controlType === 'shared_price' ? 'Price in KES' : 'Target units'}
                  <input type="number" min="0.01" max={controlType === 'shared_price' ? 10000000 : 1000000} step={controlType === 'shared_price' ? '0.01' : '1'} value={value} onChange={event => setValue(event.target.value)} required className="mt-2 w-full rounded-lg border border-white/15 bg-[#111715] p-3 text-sm text-white" />
                </label>
                <button disabled={working} className="rounded-lg border border-amber-300/40 px-4 py-3 text-sm font-black text-amber-100 disabled:opacity-50">Submit for explicit approval</button>
              </form>
            </section>

            <section className="space-y-3 rounded-2xl border border-white/10 bg-white/5 p-5">
              <h2 className="text-lg font-black">Active shared controls</h2>
              {(data.controls || []).length === 0 && <p className="text-sm text-white/50">No shared controls have been approved yet.</p>}
              {(data.controls || []).map(control => (
                <article key={control.product_id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 p-4">
                  <p className="font-bold">{productName(control.product_id)}</p>
                  <div className="text-right text-sm text-white/70">
                    {control.shared_price !== null && <p>Shared offer price: KES {Number(control.shared_price).toFixed(2)}</p>}
                    {control.stock_target !== null && <p>Stock-alert target: {control.stock_target} units</p>}
                    <p className="mt-1 text-xs text-white/45">Updated {new Date(control.updated_at).toLocaleString()}</p>
                  </div>
                </article>
              ))}
            </section>

            <section className="space-y-3 rounded-2xl border border-white/10 bg-white/5 p-5">
              <h2 className="text-lg font-black">Branch stock on hand</h2>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px] text-left text-sm">
                  <thead className="text-xs uppercase text-white/45"><tr><th className="py-2">Branch</th><th>Product</th><th>Available</th></tr></thead>
                  <tbody>{(data.stock || []).map((row, index) => <tr key={`${row.application_id}-${row.product_id}-${index}`} className="border-t border-white/10">
                    <td className="py-3">{locationName(row.application_id)}</td><td>{productName(row.product_id)}</td><td>{row.available_quantity}</td>
                  </tr>)}</tbody>
                </table>
              </div>
            </section>

            <section className="space-y-3 rounded-2xl border border-white/10 bg-white/5 p-5">
              <h2 className="text-lg font-black">Shared control requests</h2>
              {(data.requests || []).length === 0 && <p className="text-sm text-white/50">No control requests yet.</p>}
              {(data.requests || []).map(request => (
                <article key={request.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 p-4">
                  <div>
                    <p className="font-bold">{productName(request.product_id)} · {request.control_type === 'shared_price' ? `KES ${Number(request.proposed_value).toFixed(2)}` : `${request.proposed_value} unit target`}</p>
                    <p className="mt-1 text-xs capitalize text-white/50">{request.status} · {new Date(request.created_at).toLocaleString()}</p>
                  </div>
                  {request.status === 'pending' && <div className="flex gap-2">
                    <button disabled={working} onClick={() => void review(request.id, 'approve')} className="rounded-lg bg-emerald-400 px-3 py-2 text-xs font-black text-[#08100c] disabled:opacity-50">Approve</button>
                    <button disabled={working} onClick={() => void review(request.id, 'reject')} className="rounded-lg border border-rose-300/40 px-3 py-2 text-xs font-black text-rose-200 disabled:opacity-50">Reject</button>
                  </div>}
                </article>
              ))}
            </section>

            <section className="space-y-3 rounded-2xl border border-white/10 bg-white/5 p-5">
              <h2 className="text-lg font-black">Audited stock transfers</h2>
              {(data.transfers || []).length === 0 && <p className="text-sm text-white/50">No stock transfers yet.</p>}
              {(data.transfers || []).map(transfer => <article key={transfer.id} className="rounded-xl border border-white/10 p-4 text-sm">
                <p className="font-bold">{transfer.quantity} × {productName(transfer.product_id)}</p>
                <p className="mt-1 text-xs text-white/55">{locationName(transfer.source_application_id)} → {locationName(transfer.destination_application_id)} · {new Date(transfer.created_at).toLocaleString()}</p>
                <p className="mt-1 break-all text-[10px] text-white/35">Transfer audit ID: {transfer.id}</p>
              </article>)}
            </section>
          </>
        )}
      </div>
    </main>
  );
}
