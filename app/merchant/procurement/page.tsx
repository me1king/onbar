'use client';

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Plus, X } from 'lucide-react';
import { merchantSupabase } from '@/lib/merchantSupabaseClient';

type Location = { id: string; business_name: string; trading_name: string | null };
type Item = { name: string; quantity: string; unit: string };
type Supplier = { name: string; email: string };
type ProcurementRequest = {
  id: string;
  title: string;
  requested_items: Item[];
  status: string;
  awarded_quote_id: string | null;
  created_at: string;
};
type Quote = {
  id: string;
  request_id: string;
  supplier_name: string;
  supplier_email: string;
  status: string;
  quote_items: Array<{ name: string; quantity: number; unit: string; unit_price_ksh: number }> | null;
  quoted_total_ksh: number | null;
  expected_delivery_on: string | null;
  supplier_note: string | null;
  invoice_reference: string | null;
  invoice_total_ksh: number | null;
};
type Product = { id: number; name: string };
type StockBatch = { id: string; product_id: number; lot_code: string; unit_cost_ksh: number | null };
type ProductCost = { product_id: number; unit_cost_ksh: number; cost_unit: string; updated_at: string };
type SupplierInvoice = {
  id: string;
  quote_id: string;
  original_filename: string;
  content_type: string;
  file_size_bytes: number;
  invoice_reference: string;
  invoice_total_ksh: number;
  status: 'uploaded' | 'confirmed';
  created_at: string;
  confirmed_at: string | null;
};
type InvoiceLineInput = {
  productId: string;
  batchId: string;
  description: string;
  quantity: string;
  unit: string;
  unitCostKsh: string;
};
type Invite = { quoteId: string; supplierName: string; supplierEmail: string; url: string };
type RestockSuggestion = {
  productId: number;
  name: string;
  available: number;
  threshold: number;
  soldUnits30d: number;
  suggestedUnits: number;
};

const money = (amount: number) => new Intl.NumberFormat('en-KE', {
  style: 'currency',
  currency: 'KES',
  maximumFractionDigits: 2
}).format(amount);

const emptyInvoiceLine = (): InvoiceLineInput => ({
  productId: '',
  batchId: '',
  description: '',
  quantity: '1',
  unit: 'each',
  unitCostKsh: ''
});

export default function MerchantProcurementPage() {
  const [token, setToken] = useState('');
  const [locations, setLocations] = useState<Location[]>([]);
  const [applicationId, setApplicationId] = useState('');
  const [requests, setRequests] = useState<ProcurementRequest[]>([]);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [invoices, setInvoices] = useState<SupplierInvoice[]>([]);
  const [invoiceProducts, setInvoiceProducts] = useState<Product[]>([]);
  const [invoiceBatches, setInvoiceBatches] = useState<StockBatch[]>([]);
  const [productCosts, setProductCosts] = useState<ProductCost[]>([]);
  const [invoiceDrafts, setInvoiceDrafts] = useState<Record<string, InvoiceLineInput[]>>({});
  const [invoiceReviewConfirmed, setInvoiceReviewConfirmed] = useState<Record<string, boolean>>({});
  const [invoiceError, setInvoiceError] = useState('');
  const [uploadingQuoteId, setUploadingQuoteId] = useState('');
  const [restockSuggestions, setRestockSuggestions] = useState<RestockSuggestion[]>([]);
  const [restockError, setRestockError] = useState('');
  const [title, setTitle] = useState('');
  const [items, setItems] = useState<Item[]>([{ name: '', quantity: '1', unit: 'case' }]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([{ name: '', email: '' }]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async (accessToken: string, preferredLocationId?: string) => {
    const businessResponse = await fetch('/api/merchant/business/branches', {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store'
    });
    const business = await businessResponse.json() as { locations?: Location[]; error?: string };
    if (!businessResponse.ok) throw new Error(business.error || 'Could not load your business locations.');
    const nextLocations = business.locations || [];
    setLocations(nextLocations);
    const requestedId = preferredLocationId || applicationId;
    const currentId = nextLocations.some(location => location.id === requestedId) ? requestedId : nextLocations[0]?.id || '';
    setApplicationId(currentId);
    if (!currentId) {
      setRequests([]);
      setQuotes([]);
      setRestockSuggestions([]);
      setRestockError('');
      return;
    }
    const response = await fetch(`/api/merchant/procurement?applicationId=${encodeURIComponent(currentId)}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store'
    });
    const result = await response.json() as {
      requests?: ProcurementRequest[];
      quotes?: Quote[];
      restockSuggestions?: RestockSuggestion[];
      restockSuggestionsError?: string | null;
      error?: string;
    };
    if (!response.ok) throw new Error(result.error || 'Could not load supplier orders.');
    setRequests(result.requests || []);
    setQuotes(result.quotes || []);
    setRestockSuggestions(result.restockSuggestions || []);
    setRestockError(result.restockSuggestionsError || '');
    try {
      const invoiceResponse = await fetch(`/api/merchant/procurement/invoices?applicationId=${encodeURIComponent(currentId)}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: 'no-store'
      });
      const invoiceResult = await invoiceResponse.json() as {
        invoices?: SupplierInvoice[];
        products?: Product[];
        batches?: StockBatch[];
        costs?: ProductCost[];
        error?: string;
      };
      if (!invoiceResponse.ok) throw new Error(invoiceResult.error || 'Invoice capture is unavailable.');
      setInvoices(invoiceResult.invoices || []);
      setInvoiceProducts(invoiceResult.products || []);
      setInvoiceBatches(invoiceResult.batches || []);
      setProductCosts(invoiceResult.costs || []);
      setInvoiceError('');
    } catch (cause) {
      setInvoices([]);
      setInvoiceProducts([]);
      setInvoiceBatches([]);
      setProductCosts([]);
      setInvoiceError(cause instanceof Error ? cause.message : 'Invoice capture is unavailable.');
    }
  }, [applicationId]);

  useEffect(() => {
    let active = true;
    async function initialize() {
      try {
        if (!merchantSupabase) throw new Error('Merchant sign-in is not configured.');
        const { data: { session }, error: sessionError } = await merchantSupabase.auth.getSession();
        if (sessionError) throw sessionError;
        if (!session?.access_token) throw new Error('Sign in with the verified email on your approved merchant application.');
        if (active) setToken(session.access_token);
        await load(session.access_token);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not load supplier orders.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void initialize();
    return () => { active = false; };
  }, [load]);

  const quotesByRequest = useMemo(() => quotes.reduce<Record<string, Quote[]>>((grouped, quote) => {
    (grouped[quote.request_id] ||= []).push(quote);
    return grouped;
  }, {}), [quotes]);

  async function submitRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !applicationId) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/merchant/procurement', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create-request',
          applicationId,
          title,
          items: items.map(item => ({ ...item, quantity: Number(item.quantity) })),
          suppliers
        })
      });
      const result = await response.json() as { requestId?: string; invites?: Invite[]; error?: string };
      if (!response.ok) throw new Error(result.error || 'Could not create the supplier request.');
      setInvites(result.invites || []);
      setTitle('');
      setItems([{ name: '', quantity: '1', unit: 'case' }]);
      setSuppliers([{ name: '', email: '' }]);
      await load(token);
      setNotice('Request created. Send each supplier their private invitation link.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not create the supplier request.');
    } finally {
      setSaving(false);
    }
  }

  async function action(payload: Record<string, string>) {
    if (!token || !applicationId) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/merchant/procurement', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ applicationId, ...payload })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Could not update supplier order.');
      await load(token);
      setNotice(payload.action === 'award-quote' ? 'Quote selected. The supplier can now accept the order.'
        : 'Delivery receipt recorded.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update supplier order.');
    } finally {
      setSaving(false);
    }
  }

  async function copyLink(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      setNotice('Private supplier link copied.');
    } catch {
      setError('Copy was blocked by the browser. Select and copy the supplier link.');
    }
  }

  async function uploadInvoice(event: FormEvent<HTMLFormElement>, quoteId: string) {
    event.preventDefault();
    if (!token || !applicationId) return;
    setUploadingQuoteId(quoteId);
    setError('');
    setNotice('');
    try {
      const form = new FormData(event.currentTarget);
      form.set('applicationId', applicationId);
      form.set('quoteId', quoteId);
      const response = await fetch('/api/merchant/procurement/invoices', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Could not save this private invoice.');
      await load(token, applicationId);
      setNotice('Invoice stored privately. Match actual invoice line costs to catalog products before syncing.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save this private invoice.');
    } finally {
      setUploadingQuoteId('');
    }
  }

  async function viewInvoice(invoiceId: string) {
    if (!token || !applicationId) return;
    try {
      const response = await fetch(`/api/merchant/procurement/invoices?applicationId=${encodeURIComponent(applicationId)}&invoiceId=${encodeURIComponent(invoiceId)}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store'
      });
      const result = await response.json() as { url?: string; error?: string };
      if (!response.ok || !result.url) throw new Error(result.error || 'Could not open the private invoice.');
      window.open(result.url, '_blank', 'noopener,noreferrer');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not open the private invoice.');
    }
  }

  async function confirmInvoiceCosts(invoiceId: string) {
    if (!token || !applicationId) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const lines = (invoiceDrafts[invoiceId] || []).map(line => ({
        ...line,
        productId: Number(line.productId),
        quantity: Number(line.quantity),
        unitCostKsh: Number(line.unitCostKsh)
      }));
      const response = await fetch('/api/merchant/procurement/invoices', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'confirm-costs', applicationId, invoiceId, lines })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Could not confirm invoice costs.');
      await load(token, applicationId);
      setNotice('Verified item costs were synced to this location and the selected stock lots. The source invoice and before/after changes are retained for audit.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not confirm invoice costs.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 text-slate-950 sm:px-8">
      <div className="mx-auto max-w-6xl space-y-7">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.2em] text-emerald-700">Merchant procurement</p>
            <h1 className="mt-2 text-3xl font-black">Supplier purchase orders</h1>
            <p className="mt-2 max-w-2xl text-sm text-slate-600">Request itemized quotes, select a supplier, track acceptance and delivery, and keep invoice references in one place.</p>
          </div>
          <nav className="flex flex-wrap gap-2">
            <Link href="/merchant/business" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold">Business locations</Link>
            <Link href="/merchant/events" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold">Events & groups</Link>
            <Link href="/merchant/tax" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold">Tax records</Link>
          </nav>
        </header>
        {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}</p>}
        {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">{notice}</p>}
        {loading ? <section className="rounded-2xl bg-white p-6 text-slate-600">Loading supplier orders…</section>
          : locations.length === 0 ? <section className="rounded-2xl bg-white p-8 text-slate-600">No approved business location is linked to this account.</section>
            : (
              <>
                <label className="grid max-w-xl gap-2 text-sm font-bold">Business location
                  <select value={applicationId} onChange={event => {
                    const locationId = event.target.value;
                    setApplicationId(locationId);
                    void load(token, locationId);
                  }} className="h-11 rounded-lg border border-slate-300 bg-white px-3">
                    {locations.map(location => <option key={location.id} value={location.id}>{location.trading_name || location.business_name}</option>)}
                  </select>
                </label>

                <section className="space-y-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-5">
                  <div>
                    <h2 className="text-lg font-black">Suggested restock</h2>
                    <p className="text-sm text-emerald-950">Estimates use saved low-stock thresholds and traced delivered sales from the last 30 days. Suggestions target about 14 days of demand or twice the threshold. Nothing is purchased automatically.</p>
                  </div>
                  {restockError && <p role="status" className="text-sm text-amber-800">{restockError}</p>}
                  {!restockError && !restockSuggestions.length && <p className="text-sm text-slate-600">No products currently meet a saved low-stock threshold.</p>}
                  {restockSuggestions.map(suggestion => (
                    <article key={suggestion.productId} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white p-3">
                      <div>
                        <p className="font-bold">{suggestion.name}</p>
                        <p className="text-xs text-slate-600">{suggestion.available} in stock · threshold {suggestion.threshold} · {suggestion.soldUnits30d} traced sales in 30 days</p>
                      </div>
                      <button type="button" onClick={() => setItems(current => {
                        const nextItem = { name: suggestion.name, quantity: String(suggestion.suggestedUnits), unit: 'units' };
                        return current.length === 1 && !current[0].name.trim()
                          ? [nextItem]
                          : [...current, nextItem];
                      })} className="rounded-lg border border-emerald-700 px-3 py-2 text-sm font-bold text-emerald-800">
                        Add {suggestion.suggestedUnits} to request
                      </button>
                    </article>
                  ))}
                </section>

                <form onSubmit={submitRequest} className="space-y-5 rounded-2xl border border-slate-200 bg-white p-6">
                  <div><h2 className="text-xl font-black">Request supplier quotes</h2><p className="mt-1 text-sm text-slate-600">Links are private bearer invitations. Send them directly to the named suppliers.</p></div>
                  <label className="grid gap-1 text-sm font-bold">Request title
                    <input required minLength={3} maxLength={160} value={title} onChange={event => setTitle(event.target.value)}
                      placeholder="Weekend stock order" className="h-11 rounded-lg border border-slate-300 px-3" />
                  </label>
                  <div className="space-y-3">
                    <div className="flex items-center justify-between"><h3 className="font-black">Products and quantities</h3>
                      <button type="button" disabled={items.length >= 100} onClick={() => setItems(current => [...current, { name: '', quantity: '1', unit: 'case' }])}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-2 text-sm font-bold"><Plus size={15} /> Add item</button></div>
                    {items.map((item, index) => (
                      <div key={index} className="grid gap-2 sm:grid-cols-[1fr_130px_150px_auto]">
                        <input required maxLength={120} aria-label="Product name" placeholder="Product name" value={item.name}
                          onChange={event => setItems(current => current.map((row, i) => i === index ? { ...row, name: event.target.value } : row))}
                          className="h-11 rounded-lg border border-slate-300 px-3" />
                        <input required type="number" min="1" max="100000" aria-label="Quantity" placeholder="Quantity" value={item.quantity}
                          onChange={event => setItems(current => current.map((row, i) => i === index ? { ...row, quantity: event.target.value } : row))}
                          className="h-11 rounded-lg border border-slate-300 px-3" />
                        <input required maxLength={30} aria-label="Unit" placeholder="Unit (e.g. case)" value={item.unit}
                          onChange={event => setItems(current => current.map((row, i) => i === index ? { ...row, unit: event.target.value } : row))}
                          className="h-11 rounded-lg border border-slate-300 px-3" />
                        <button type="button" disabled={items.length <= 1} aria-label="Remove item" onClick={() => setItems(current => current.filter((_, i) => i !== index))}
                          className="rounded-lg border border-slate-300 px-3 disabled:opacity-40"><X size={16} /></button>
                      </div>
                    ))}
                  </div>
                  <div className="space-y-3">
                    <div className="flex items-center justify-between"><h3 className="font-black">Invite suppliers</h3>
                      <button type="button" disabled={suppliers.length >= 10} onClick={() => setSuppliers(current => [...current, { name: '', email: '' }])}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-2 text-sm font-bold"><Plus size={15} /> Add supplier</button></div>
                    {suppliers.map((supplier, index) => (
                      <div key={index} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                        <input required minLength={2} maxLength={160} aria-label="Supplier name" placeholder="Supplier name" value={supplier.name}
                          onChange={event => setSuppliers(current => current.map((row, i) => i === index ? { ...row, name: event.target.value } : row))}
                          className="h-11 rounded-lg border border-slate-300 px-3" />
                        <input required type="email" maxLength={254} aria-label="Supplier email" placeholder="Supplier email" value={supplier.email}
                          onChange={event => setSuppliers(current => current.map((row, i) => i === index ? { ...row, email: event.target.value } : row))}
                          className="h-11 rounded-lg border border-slate-300 px-3" />
                        <button type="button" disabled={suppliers.length <= 1} aria-label="Remove supplier" onClick={() => setSuppliers(current => current.filter((_, i) => i !== index))}
                          className="rounded-lg border border-slate-300 px-3 disabled:opacity-40"><X size={16} /></button>
                      </div>
                    ))}
                  </div>
                  <button disabled={saving} className="rounded-xl bg-emerald-700 px-5 py-3 font-black text-white disabled:opacity-50">
                    {saving ? 'Creating request…' : 'Create request and invitations'}
                  </button>
                </form>

                {invites.length > 0 && (
                  <section className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50 p-6">
                    <h2 className="font-black">Send private supplier invitations</h2>
                    <p className="text-sm text-amber-950">These links are shown only now. Copy each one and send it directly to the named supplier; they expire in 30 days.</p>
                    {invites.map(invite => (
                      <div key={invite.quoteId} className="flex flex-wrap items-center gap-3 rounded-xl bg-white p-3">
                        <div className="min-w-0 flex-1"><p className="font-bold">{invite.supplierName}</p><p className="text-xs text-slate-500">{invite.supplierEmail}</p></div>
                        <input readOnly value={invite.url} aria-label={`${invite.supplierName} invitation link`} className="min-w-0 flex-[2] rounded-lg border border-slate-200 px-3 py-2 text-xs" />
                        <button onClick={() => void copyLink(invite.url)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-bold">Copy link</button>
                      </div>
                    ))}
                  </section>
                )}

                <section className="space-y-4">
                  <h2 className="text-xl font-black">Purchase request history</h2>
                  {invoiceError && <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">{invoiceError}</p>}
                  {requests.length === 0 ? <p className="rounded-2xl bg-white p-6 text-sm text-slate-600">No supplier requests yet.</p>
                    : requests.map(request => (
                      <article key={request.id} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div><h3 className="text-lg font-black">{request.title}</h3>
                            <p className="mt-1 text-xs text-slate-500">{new Date(request.created_at).toLocaleDateString()} · {request.requested_items.map(item => `${item.quantity} ${item.unit} ${item.name}`).join(' · ')}</p></div>
                          <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold capitalize">{request.status}</span>
                        </div>
                        <div className="grid gap-3 md:grid-cols-2">
                          {(quotesByRequest[request.id] || []).map(quote => (
                            <div key={quote.id} className="space-y-2 rounded-xl border border-slate-200 p-4">
                              <div className="flex justify-between gap-3"><strong>{quote.supplier_name}</strong><span className="text-xs capitalize text-slate-500">{quote.status.replaceAll('_', ' ')}</span></div>
                              <p className="text-xs text-slate-500">{quote.supplier_email}</p>
                              {quote.quoted_total_ksh != null && <p className="text-lg font-black">{money(Number(quote.quoted_total_ksh))}</p>}
                              {quote.expected_delivery_on && <p className="text-sm">Expected delivery: {quote.expected_delivery_on}</p>}
                              {quote.supplier_note && <p className="text-sm text-slate-600">{quote.supplier_note}</p>}
                              {quote.invoice_reference && <p className="text-sm">Invoice: {quote.invoice_reference} · {money(Number(quote.invoice_total_ksh))}</p>}
                              {request.status === 'open' && quote.status === 'quoted' && (
                                <button disabled={saving} onClick={() => void action({ action: 'award-quote', requestId: request.id, quoteId: quote.id })}
                                  className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-black text-white disabled:opacity-50">Award this quote</button>
                              )}
                              {quote.status === 'in_transit' && (
                                <button disabled={saving} onClick={() => void action({ action: 'confirm-received', quoteId: quote.id })}
                                  className="rounded-lg border border-emerald-700 px-4 py-2 text-sm font-bold text-emerald-800 disabled:opacity-50">Confirm delivery received</button>
                              )}
                              {quote.status === 'received' && !invoices.some(invoice => invoice.quote_id === quote.id) && (
                                <form onSubmit={event => void uploadInvoice(event, quote.id)} className="space-y-2 border-t border-slate-200 pt-3">
                                  <p className="text-sm font-bold">Capture supplier invoice privately</p>
                                  <input required name="invoiceReference" maxLength={120} placeholder="Invoice reference"
                                    aria-label="Invoice reference" className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm" />
                                  <input required name="invoiceTotalKsh" type="number" min="0" max="1000000000" step="0.01"
                                    placeholder="Full invoice total (KES)" aria-label="Full invoice total in KES"
                                    className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm" />
                                  <input required name="file" type="file" accept="application/pdf,image/jpeg,image/png,image/webp"
                                    aria-label="Supplier invoice document" className="w-full text-sm" />
                                  <p className="text-xs text-slate-500">PDF, JPEG, PNG, or WebP · max 10 MB. Stored in private storage and opened only through a short-lived, authenticated link.</p>
                                  <button disabled={uploadingQuoteId === quote.id} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
                                    {uploadingQuoteId === quote.id ? 'Uploading privately…' : 'Save invoice'}
                                  </button>
                                </form>
                              )}
                              {invoices.filter(invoice => invoice.quote_id === quote.id).map(invoice => {
                                const lines = invoiceDrafts[invoice.id] || [emptyInvoiceLine()];
                                return (
                                  <section key={invoice.id} className="space-y-3 border-t border-slate-200 pt-3">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <div>
                                        <p className="font-bold">Invoice {invoice.invoice_reference}</p>
                                        <p className="text-xs text-slate-500">{invoice.original_filename} · {money(Number(invoice.invoice_total_ksh))} · {invoice.status}</p>
                                      </div>
                                      <button type="button" onClick={() => void viewInvoice(invoice.id)}
                                        className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold">Open private copy</button>
                                    </div>
                                    {invoice.status === 'confirmed' ? (
                                      <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">
                                        Confirmed {invoice.confirmed_at ? new Date(invoice.confirmed_at).toLocaleString() : ''}. Costs shown in the location record were entered as per-unit line costs from this invoice.
                                      </p>
                                    ) : (
                                      <div className="space-y-3 rounded-lg bg-slate-50 p-3">
                                        <div>
                                          <p className="text-sm font-bold">Verify invoice lines before syncing</p>
                                          <p className="text-xs text-slate-600">Choose the exact catalog item and enter its printed unit cost. The invoice total is never divided or used to invent a product cost. Optionally select the matching received lot.</p>
                                        </div>
                                        {lines.map((line, index) => {
                                          const selectedProductId = Number(line.productId);
                                          const currentCost = productCosts.find(cost => cost.product_id === selectedProductId);
                                          return (
                                            <div key={index} className="grid gap-2 rounded-lg bg-white p-3">
                                              <select required aria-label="Matched catalog product" value={line.productId}
                                                onChange={event => {
                                                  const productId = event.target.value;
                                                  const product = invoiceProducts.find(item => String(item.id) === productId);
                                                  setInvoiceDrafts(current => ({
                                                    ...current,
                                                    [invoice.id]: (current[invoice.id] || [emptyInvoiceLine()]).map((row, rowIndex) => rowIndex === index
                                                      ? { ...row, productId, description: row.description || product?.name || '' }
                                                      : row)
                                                  }));
                                                }}
                                                className="h-10 rounded-lg border border-slate-300 px-2 text-sm">
                                                <option value="">Match catalog product</option>
                                                {invoiceProducts.map(product => <option key={product.id} value={product.id}>{product.name}</option>)}
                                              </select>
                                              <input required maxLength={120} aria-label="Description printed on invoice" placeholder="Description printed on invoice"
                                                value={line.description} onChange={event => setInvoiceDrafts(current => ({
                                                  ...current,
                                                  [invoice.id]: (current[invoice.id] || [emptyInvoiceLine()]).map((row, rowIndex) => rowIndex === index ? { ...row, description: event.target.value } : row)
                                                }))} className="h-10 rounded-lg border border-slate-300 px-3 text-sm" />
                                              <div className="grid gap-2 sm:grid-cols-3">
                                                <input required type="number" min="0.001" max="1000000" step="0.001" aria-label="Invoice item quantity"
                                                  value={line.quantity} onChange={event => setInvoiceDrafts(current => ({
                                                    ...current,
                                                    [invoice.id]: (current[invoice.id] || [emptyInvoiceLine()]).map((row, rowIndex) => rowIndex === index ? { ...row, quantity: event.target.value } : row)
                                                  }))} className="h-10 rounded-lg border border-slate-300 px-3 text-sm" />
                                                <input required maxLength={30} aria-label="Invoice item unit" placeholder="Unit (e.g. bottles)"
                                                  value={line.unit} onChange={event => setInvoiceDrafts(current => ({
                                                    ...current,
                                                    [invoice.id]: (current[invoice.id] || [emptyInvoiceLine()]).map((row, rowIndex) => rowIndex === index ? { ...row, unit: event.target.value } : row)
                                                  }))} className="h-10 rounded-lg border border-slate-300 px-3 text-sm" />
                                                <input required type="number" min="0.01" max="100000000" step="0.01" aria-label="Printed per-unit cost in KES"
                                                  placeholder="Printed unit cost (KES)" value={line.unitCostKsh} onChange={event => setInvoiceDrafts(current => ({
                                                    ...current,
                                                    [invoice.id]: (current[invoice.id] || [emptyInvoiceLine()]).map((row, rowIndex) => rowIndex === index ? { ...row, unitCostKsh: event.target.value } : row)
                                                  }))} className="h-10 rounded-lg border border-slate-300 px-3 text-sm" />
                                              </div>
                                              {currentCost && <p className="text-xs text-slate-600">Current recorded item cost: {money(Number(currentCost.unit_cost_ksh))} / {currentCost.cost_unit}</p>}
                                              <select aria-label="Optional received stock lot" value={line.batchId}
                                                onChange={event => setInvoiceDrafts(current => ({
                                                  ...current,
                                                  [invoice.id]: (current[invoice.id] || [emptyInvoiceLine()]).map((row, rowIndex) => rowIndex === index ? { ...row, batchId: event.target.value } : row)
                                                }))} className="h-10 rounded-lg border border-slate-300 px-2 text-sm">
                                                <option value="">Do not change a specific stock lot</option>
                                                {invoiceBatches.filter(batch => batch.product_id === selectedProductId).map(batch => (
                                                  <option key={batch.id} value={batch.id}>{batch.lot_code}{batch.unit_cost_ksh == null ? '' : ` · current ${money(Number(batch.unit_cost_ksh))}`}</option>
                                                ))}
                                              </select>
                                              {lines.length > 1 && <button type="button" onClick={() => setInvoiceDrafts(current => ({
                                                ...current,
                                                [invoice.id]: lines.filter((_, rowIndex) => rowIndex !== index)
                                              }))} className="justify-self-start text-xs font-bold text-rose-700">Remove line</button>}
                                            </div>
                                          );
                                        })}
                                        <button type="button" disabled={lines.length >= 100} onClick={() => setInvoiceDrafts(current => ({
                                          ...current,
                                          [invoice.id]: [...(current[invoice.id] || [emptyInvoiceLine()]), emptyInvoiceLine()]
                                        }))} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold">Add invoice line</button>
                                        <label className="flex items-start gap-2 text-sm">
                                          <input type="checkbox" checked={invoiceReviewConfirmed[invoice.id] || false}
                                            onChange={event => setInvoiceReviewConfirmed(current => ({ ...current, [invoice.id]: event.target.checked }))}
                                            className="mt-1" />
                                          <span>I checked every selected product and per-unit cost against the uploaded invoice. I understand this will update this location’s current item cost and any selected lot, and create an audit record.</span>
                                        </label>
                                        <button type="button" disabled={saving || !invoiceReviewConfirmed[invoice.id] || invoiceProducts.length === 0}
                                          onClick={() => void confirmInvoiceCosts(invoice.id)}
                                          className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-black text-white disabled:opacity-50">
                                          {saving ? 'Syncing verified costs…' : 'Confirm and sync costs'}
                                        </button>
                                      </div>
                                    )}
                                  </section>
                                );
                              })}
                            </div>
                          ))}
                        </div>
                      </article>
                    ))}
                </section>
              </>
            )}
      </div>
    </main>
  );
}
