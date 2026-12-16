'use client';

import { useEffect, useMemo, useState } from 'react';
import { CreditCard, Loader2, Search } from 'lucide-react';

type PaidInvoice = {
  id: string;
  invoiceNumber: string;
  invoiceType: string;
  amountKes: number;
  periodStart: string | null;
  periodEnd: string | null;
  paymentMethod: string | null;
  paymentReferenceSuffix: string | null;
  paidAt: string;
  enrollmentId: string | null;
  plan: string | null;
  currentPaidPeriod: boolean;
  merchantCode: string | null;
  businessName: string;
};

type PaidInvoicesResponse = {
  invoices?: PaidInvoice[];
  totalPaidKes?: number;
  invoiceCount?: number;
  paidMerchantCount?: number;
  currentlyCoveredCount?: number;
  registerTruncated?: boolean;
  error?: string;
};

const currency = new Intl.NumberFormat('en-KE', {
  style: 'currency',
  currency: 'KES',
  maximumFractionDigits: 0
});

export default function MerchantPaymentsPage() {
  const [invoices, setInvoices] = useState<PaidInvoice[]>([]);
  const [invoiceCount, setInvoiceCount] = useState(0);
  const [totalPaidKes, setTotalPaidKes] = useState(0);
  const [paidMerchantCount, setPaidMerchantCount] = useState(0);
  const [currentlyCoveredCount, setCurrentlyCoveredCount] = useState(0);
  const [registerTruncated, setRegisterTruncated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');

  useEffect(() => {
    let active = true;
    fetch('/api/admin/merchant-paid-invoices', { cache: 'no-store' })
      .then(async response => {
        const result = await response.json() as PaidInvoicesResponse;
        if (!response.ok) throw new Error(result.error || 'Could not load paid merchant invoices.');
        if (active) {
          setInvoices(result.invoices || []);
          setInvoiceCount(Number(result.invoiceCount || 0));
          setTotalPaidKes(Number(result.totalPaidKes || 0));
          setPaidMerchantCount(Number(result.paidMerchantCount || 0));
          setCurrentlyCoveredCount(Number(result.currentlyCoveredCount || 0));
          setRegisterTruncated(Boolean(result.registerTruncated));
        }
      })
      .catch(cause => {
        if (!active) return;
        console.error('[MerchantPaidInvoices] Could not load paid invoices:', cause);
        setError(cause instanceof Error ? cause.message : 'Could not load paid merchant invoices.');
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const filteredInvoices = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return invoices;
    return invoices.filter(invoice => [
      invoice.businessName,
      invoice.merchantCode,
      invoice.invoiceNumber,
      invoice.plan,
      invoice.paymentMethod
    ].some(value => value?.toLowerCase().includes(term)));
  }, [invoices, search]);

  return (
    <main className="mx-auto max-w-7xl space-y-6 p-4 sm:p-8">
      <header className="flex items-start gap-4">
        <div className="rounded-2xl bg-emerald-100 p-3 text-emerald-800"><CreditCard size={22} /></div>
        <div>
          <p className="text-xs font-black uppercase tracking-[0.2em] text-slate-500">Finance · Merchant billing</p>
          <h1 className="mt-1 text-2xl font-black text-slate-950">Paid merchant subscriptions</h1>
          <p className="mt-2 max-w-3xl text-sm text-slate-600">
            Counts registered paid merchant subscription invoices and distinct merchant businesses, not customer orders. Payment references are masked; pending, waived and void invoices are excluded.
          </p>
        </div>
      </header>

      {error && <p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-semibold text-rose-800">{error}</p>}

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Paid subscription totals">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-widest text-slate-500">Recorded paid invoices</p>
          <p className="mt-2 text-3xl font-black text-slate-950">{loading ? '—' : invoiceCount.toLocaleString()}</p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-widest text-slate-500">Merchants with a paid subscription</p>
          <p className="mt-2 text-3xl font-black text-slate-950">{loading ? '—' : paidMerchantCount.toLocaleString()}</p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-widest text-slate-500">Total recorded subscription payments</p>
          <p className="mt-2 text-3xl font-black text-slate-950">{loading ? '—' : currency.format(totalPaidKes)}</p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-widest text-slate-500">Currently covered by a paid period</p>
          <p className="mt-2 text-3xl font-black text-slate-950">{loading ? '—' : currentlyCoveredCount.toLocaleString()}</p>
        </div>
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="font-bold text-slate-900">Payment register</h2>
          <label className="relative block w-full sm:max-w-sm">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder="Search merchant, invoice or plan"
              className="w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-3 text-sm outline-none focus:border-primary"
              aria-label="Search paid merchant invoices"
            />
          </label>
        </div>
        {registerTruncated && (
          <p className="border-b border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            Showing the latest {invoices.length.toLocaleString()} invoices. The totals above include all verified paid invoices.
          </p>
        )}
        {loading ? (
          <p role="status" className="flex items-center gap-2 p-6 text-sm font-semibold text-slate-500"><Loader2 size={16} className="animate-spin" /> Loading payment register…</p>
        ) : filteredInvoices.length === 0 ? (
          <p className="p-6 text-sm text-slate-500">{search ? 'No paid invoices match that search.' : 'No paid merchant invoices are recorded yet.'}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="p-3">Merchant</th>
                  <th className="p-3">Plan</th>
                  <th className="p-3">Invoice</th>
                  <th className="p-3">Period</th>
                  <th className="p-3">Amount</th>
                  <th className="p-3">Method / reference</th>
                  <th className="p-3">Paid at</th>
                  <th className="p-3">Coverage</th>
                </tr>
              </thead>
              <tbody>
                {filteredInvoices.map(invoice => (
                  <tr key={invoice.id} className="border-t border-slate-100 align-top">
                    <td className="p-3">
                      <strong className="block text-slate-900">{invoice.businessName}</strong>
                      {invoice.merchantCode && <span className="text-xs text-slate-500">{invoice.merchantCode}</span>}
                    </td>
                    <td className="p-3 capitalize">{invoice.plan?.replace(/_/g, ' ') || '—'}</td>
                    <td className="p-3">
                      <span className="block font-semibold">{invoice.invoiceNumber}</span>
                      <span className="text-xs capitalize text-slate-500">{invoice.invoiceType.replace(/_/g, ' ')}</span>
                    </td>
                    <td className="p-3 text-slate-600">
                      {invoice.periodStart && invoice.periodEnd
                        ? `${invoice.periodStart} – ${invoice.periodEnd}`
                        : 'One-time'}
                    </td>
                    <td className="p-3 font-bold">{currency.format(invoice.amountKes)}</td>
                    <td className="p-3 capitalize text-slate-600">
                      {invoice.paymentMethod?.replace(/_/g, ' ') || '—'}
                      {invoice.paymentReferenceSuffix && <span className="block text-xs text-slate-500">••••{invoice.paymentReferenceSuffix}</span>}
                    </td>
                    <td className="p-3 text-slate-600">{new Date(invoice.paidAt).toLocaleString('en-KE')}</td>
                    <td className="p-3">
                      <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${invoice.currentPaidPeriod ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>
                        {invoice.currentPaidPeriod ? 'Current' : 'Historical'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
