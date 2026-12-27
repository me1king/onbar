'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Download } from 'lucide-react';
import { merchantSupabase } from '@/lib/merchantSupabaseClient';

type Location = { id: string; business_name: string; trading_name: string | null };
type Sale = { applicationId: string; reference: string; occurredAt: string; totalKsh: number };
type Expense = {
  id: string;
  application_id: string;
  incurred_on: string;
  category: string;
  description: string;
  amount_ksh: number;
  receipt_reference: string | null;
};

const money = (amount: number) => new Intl.NumberFormat('en-KE', {
  style: 'currency',
  currency: 'KES',
  maximumFractionDigits: 2
}).format(amount);

export default function MerchantTaxPage() {
  const [locations, setLocations] = useState<Location[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [applicationId, setApplicationId] = useState('');
  const [periodStart, setPeriodStart] = useState('');
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async (accessToken: string) => {
    const response = await fetch('/api/merchant/tax-records', {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store'
    });
    const result = await response.json() as {
      locations?: Location[];
      sales?: Sale[];
      expenses?: Expense[];
      periodStart?: string;
      truncated?: boolean;
      error?: string;
    };
    if (!response.ok) throw new Error(result.error || 'Could not load internal business records.');
    const nextLocations = result.locations || [];
    setLocations(nextLocations);
    setSales(result.sales || []);
    setExpenses(result.expenses || []);
    setPeriodStart(result.periodStart || '');
    setTruncated(Boolean(result.truncated));
    setApplicationId(current => nextLocations.some(location => location.id === current)
      ? current
      : nextLocations[0]?.id || '');
  }, []);

  useEffect(() => {
    let active = true;
    async function initialize() {
      try {
        if (!merchantSupabase) throw new Error('Merchant sign-in is not configured.');
        const { data: { session }, error: sessionError } = await merchantSupabase.auth.getSession();
        if (sessionError) throw sessionError;
        if (!session?.access_token) throw new Error('Sign in with the verified email on your approved merchant application.');
        await load(session.access_token);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not load internal business records.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void initialize();
    return () => { active = false; };
  }, [load]);

  const locationName = (id: string) => {
    const location = locations.find(item => item.id === id);
    return location?.trading_name || location?.business_name || id;
  };
  const visibleSales = useMemo(() => sales.filter(item => !applicationId || item.applicationId === applicationId), [applicationId, sales]);
  const visibleExpenses = useMemo(() => expenses.filter(item => !applicationId || item.application_id === applicationId), [applicationId, expenses]);
  const salesTotal = visibleSales.reduce((sum, item) => sum + Number(item.totalKsh), 0);
  const expensesTotal = visibleExpenses.reduce((sum, item) => sum + Number(item.amount_ksh), 0);

  function exportInternalRecords() {
    const escape = (value: string | number | null) => `"${String(value ?? '').replaceAll('"', '""')}"`;
    const rows = [
      ['INTERNAL RECORDS ONLY - NOT KRA OR ETIMS CERTIFIED', '', '', '', ''].map(escape).join(','),
      ['Period start', periodStart, 'Business location', locationName(applicationId), ''].map(escape).join(','),
      ['Record type', 'Reference', 'Date', 'Description', 'Amount KES'].map(escape).join(','),
      ...visibleSales.map(item => ['Sale', item.reference, item.occurredAt, 'Recorded order total', item.totalKsh].map(escape).join(',')),
      ...visibleExpenses.map(item => ['Expense', item.receipt_reference || item.id, item.incurred_on, `${item.category}: ${item.description}`, item.amount_ksh].map(escape).join(','))
    ];
    const blob = new Blob([rows.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `onlinebar-internal-records-${applicationId || 'merchant'}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
    setNotice('Internal records export downloaded. It is not a tax return, eTIMS invoice, or certified submission.');
  }

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 text-slate-950 sm:px-8">
      <div className="mx-auto max-w-6xl space-y-7">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.2em] text-emerald-700">Merchant tax records</p>
            <h1 className="mt-2 text-3xl font-black">eTIMS readiness</h1>
            <p className="mt-2 max-w-3xl text-sm text-slate-600">View recorded sales and expenses while the authorized tax-provider connection is being established.</p>
          </div>
          <nav className="flex flex-wrap gap-2">
            <Link href="/merchant/business" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold">Business locations</Link>
            <Link href="/merchant/procurement" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold">Supplier orders</Link>
            <Link href="/merchant/events" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold">Events & groups</Link>
          </nav>
        </header>

        <section className="rounded-2xl border border-amber-300 bg-amber-50 p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-black uppercase tracking-wider text-amber-900">Provider integration status</p>
              <h2 className="mt-1 text-xl font-black text-amber-950">Not connected · no eTIMS submission is available</h2>
              <p className="mt-2 max-w-4xl text-sm leading-6 text-amber-950">A live KRA/eTIMS integration requires an authorized provider, its verified API contract, merchant tax identifiers, and credentials. None are configured here. This page does not calculate VAT, create tax invoices, or certify compliance. Do not treat this export as a tax filing.</p>
            </div>
            <span className="rounded-full border border-amber-400 px-3 py-1 text-xs font-black text-amber-950">Read-only readiness</span>
          </div>
        </section>

        {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}</p>}
        {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">{notice}</p>}
        {loading ? <section className="rounded-2xl bg-white p-6 text-slate-600">Loading internal records…</section>
          : locations.length === 0 ? <section className="rounded-2xl bg-white p-8 text-slate-600">No approved business location is linked to this account.</section>
            : (
              <>
                <div className="flex flex-wrap items-end justify-between gap-4">
                  <label className="grid min-w-64 gap-2 text-sm font-bold">Business location
                    <select value={applicationId} onChange={event => setApplicationId(event.target.value)} className="h-11 rounded-lg border border-slate-300 bg-white px-3">
                      {locations.map(location => <option key={location.id} value={location.id}>{location.trading_name || location.business_name}</option>)}
                    </select>
                  </label>
                  <button onClick={exportInternalRecords} className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-3 font-bold">
                    <Download size={17} /> Export internal records (CSV)
                  </button>
                </div>
                {truncated && <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">The available preview reached a record limit. The export may not include every transaction; request a complete report from support.</p>}
                <section className="grid gap-4 sm:grid-cols-3">
                  <div className="rounded-2xl border border-slate-200 bg-white p-5"><p className="text-xs font-bold uppercase text-slate-500">Recorded sales · 365 days</p><p className="mt-2 text-2xl font-black">{money(salesTotal)}</p><p className="mt-1 text-xs text-slate-500">{visibleSales.length} paid or delivered orders</p></div>
                  <div className="rounded-2xl border border-slate-200 bg-white p-5"><p className="text-xs font-bold uppercase text-slate-500">Recorded expenses · 365 days</p><p className="mt-2 text-2xl font-black">{money(expensesTotal)}</p><p className="mt-1 text-xs text-slate-500">{visibleExpenses.length} expense records</p></div>
                  <div className="rounded-2xl border border-slate-200 bg-white p-5"><p className="text-xs font-bold uppercase text-slate-500">Record coverage</p><p className="mt-2 text-2xl font-black">365 days</p><p className="mt-1 text-xs text-slate-500">From {periodStart ? new Date(periodStart).toLocaleDateString() : '—'}</p></div>
                </section>

                <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5">
                  <div><h2 className="text-lg font-black">What is needed for an authorized integration</h2><p className="mt-1 text-sm text-slate-600">The provider and compliance details must be confirmed before a submission flow is enabled.</p></div>
                  <ul className="grid gap-2 text-sm text-slate-700 sm:grid-cols-2">
                    <li>Authorized eTIMS provider and approved API specification</li>
                    <li>Merchant KRA PIN and verified tax profile</li>
                    <li>Invoice numbering and VAT/tax classification rules</li>
                    <li>Secure provider credentials and sandbox test results</li>
                  </ul>
                </section>

                <p className="text-xs leading-5 text-slate-500">CSV export is for internal bookkeeping only. It contains recorded order totals and merchant-entered expenses; it does not establish tax treatment, produce eTIMS invoices, or replace advice from a qualified tax professional.</p>
              </>
            )}
      </div>
    </main>
  );
}
