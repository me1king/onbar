'use client';

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Download, Plus, ReceiptText } from 'lucide-react';
import { merchantSupabase } from '@/lib/merchantSupabaseClient';

type Location = { id: string; business_name: string; trading_name: string | null };
type Expense = {
  id: string;
  application_id: string;
  incurred_on: string;
  category: string;
  description: string;
  amount_ksh: number;
  receipt_reference: string | null;
};

const categories = [
  ['stock', 'Stock'],
  ['rent', 'Rent'],
  ['payroll', 'Payroll'],
  ['utilities', 'Utilities'],
  ['delivery', 'Delivery'],
  ['maintenance', 'Maintenance'],
  ['marketing', 'Marketing'],
  ['gateway_fee', 'Payment / gateway fees'],
  ['tax', 'Taxes'],
  ['refund', 'Refunds'],
  ['other', 'Other']
] as const;

const today = () => new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
const money = (amount: number) => new Intl.NumberFormat('en-KE', {
  style: 'currency',
  currency: 'KES',
  maximumFractionDigits: 2
}).format(amount);

export default function MerchantExpensesPage() {
  const [token, setToken] = useState('');
  const [locations, setLocations] = useState<Location[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [applicationId, setApplicationId] = useState('');
  const [form, setForm] = useState({
    incurredOn: today(),
    category: 'stock',
    description: '',
    amountKsh: '',
    receiptReference: ''
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const loadExpenses = useCallback(async (accessToken: string) => {
    const response = await fetch('/api/merchant/expenses', {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store'
    });
    const result = await response.json() as { locations?: Location[]; expenses?: Expense[]; error?: string };
    if (!response.ok) throw new Error(result.error || 'Could not load expenses.');
    const nextLocations = result.locations || [];
    setLocations(nextLocations);
    setExpenses(result.expenses || []);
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
        if (active) setToken(session.access_token);
        await loadExpenses(session.access_token);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not load expense tracking.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void initialize();
    return () => { active = false; };
  }, [loadExpenses]);

  const visibleExpenses = useMemo(() => expenses
    .filter(expense => !applicationId || expense.application_id === applicationId), [applicationId, expenses]);
  const total = visibleExpenses.reduce((sum, expense) => sum + Number(expense.amount_ksh), 0);

  async function addExpense(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !applicationId) return;
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/merchant/expenses', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ applicationId, ...form })
      });
      const result = await response.json() as { expense?: Expense; error?: string };
      if (!response.ok || !result.expense) throw new Error(result.error || 'Could not save this expense.');
      setExpenses(current => [result.expense!, ...current]);
      setForm({ incurredOn: today(), category: 'stock', description: '', amountKsh: '', receiptReference: '' });
      setMessage('Expense saved to this business location.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save this expense.');
    } finally {
      setSaving(false);
    }
  }

  function exportCsv() {
    const escape = (value: string | number | null) => `"${String(value ?? '').replaceAll('"', '""')}"`;
    const rows = [
      ['Date', 'Category', 'Description', 'Amount KES', 'Receipt reference'].map(escape).join(','),
      ...visibleExpenses.map(expense => [
        expense.incurred_on,
        expense.category,
        expense.description,
        Number(expense.amount_ksh).toFixed(2),
        expense.receipt_reference
      ].map(escape).join(','))
    ];
    const file = new Blob([`\uFEFF${rows.join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(file);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `merchant-expenses-${today()}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 text-slate-950 sm:px-8">
      <div className="mx-auto max-w-5xl space-y-8">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.2em] text-emerald-700">Merchant operations</p>
            <h1 className="mt-2 text-3xl font-black">Expense ledger</h1>
            <p className="mt-2 max-w-2xl text-sm text-slate-600">Record operating costs and export a basic CSV for your accountant.</p>
          </div>
          <nav className="flex flex-wrap gap-2">
            <Link href="/merchant/business" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold">Business locations</Link>
            <Link href="/merchant/insights" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold">Daily closeout</Link>
            <Link href="/merchant/finance" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold">Cash-flow forecast</Link>
            <Link href="/merchant/operations" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold">Shifts & crates</Link>
            <Link href="/merchant/learning" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold">Learning guides</Link>
          </nav>
        </header>

        {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}</p>}
        {message && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">{message}</p>}
        {loading ? <p className="rounded-2xl bg-white p-6 text-sm text-slate-500">Loading expense records…</p>
          : locations.length === 0 ? <section className="rounded-2xl bg-white p-8 text-slate-600">No approved business location is linked to this account.</section>
          : (
            <>
              <section className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-6 md:grid-cols-[1fr_auto_auto] md:items-end">
                <label className="grid gap-2 text-sm font-bold">
                  Business location
                  <select value={applicationId} onChange={event => setApplicationId(event.target.value)} className="h-11 rounded-lg border border-slate-300 px-3">
                    {locations.map(location => <option key={location.id} value={location.id}>{location.trading_name || location.business_name}</option>)}
                  </select>
                </label>
                <div className="rounded-xl bg-slate-50 px-5 py-3">
                  <span className="block text-xs font-bold uppercase text-slate-500">Recorded expenses</span>
                  <span className="text-xl font-black">{money(total)}</span>
                </div>
                <button onClick={exportCsv} disabled={!visibleExpenses.length} className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 text-sm font-bold text-white disabled:opacity-40">
                  <Download size={16} /> Export CSV
                </button>
              </section>

              <form onSubmit={addExpense} className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-6 md:grid-cols-2">
                <h2 className="md:col-span-2 flex items-center gap-2 text-lg font-black"><Plus size={18} /> Add expense</h2>
                <label className="grid gap-2 text-sm font-bold">Date
                  <input required type="date" value={form.incurredOn} onChange={event => setForm({ ...form, incurredOn: event.target.value })} className="h-11 rounded-lg border border-slate-300 px-3" />
                </label>
                <label className="grid gap-2 text-sm font-bold">Category
                  <select value={form.category} onChange={event => setForm({ ...form, category: event.target.value })} className="h-11 rounded-lg border border-slate-300 px-3">
                    {categories.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </label>
                <label className="grid gap-2 text-sm font-bold">Description
                  <input required maxLength={240} value={form.description} onChange={event => setForm({ ...form, description: event.target.value })} placeholder="e.g. Friday stock delivery" className="h-11 rounded-lg border border-slate-300 px-3" />
                </label>
                <label className="grid gap-2 text-sm font-bold">Amount (KES)
                  <input required type="number" min="0.01" max="100000000" step="0.01" value={form.amountKsh} onChange={event => setForm({ ...form, amountKsh: event.target.value })} className="h-11 rounded-lg border border-slate-300 px-3" />
                </label>
                <label className="grid gap-2 text-sm font-bold md:col-span-2">Receipt or invoice reference (optional)
                  <input maxLength={120} value={form.receiptReference} onChange={event => setForm({ ...form, receiptReference: event.target.value })} className="h-11 rounded-lg border border-slate-300 px-3" />
                </label>
                <div className="md:col-span-2">
                  <button disabled={saving} className="inline-flex h-11 items-center gap-2 rounded-lg bg-emerald-700 px-5 font-bold text-white disabled:opacity-50">
                    <ReceiptText size={16} /> {saving ? 'Saving…' : 'Save expense'}
                  </button>
                </div>
              </form>

              <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
                <h2 className="border-b border-slate-100 px-6 py-4 font-black">Recent expenses</h2>
                {visibleExpenses.length ? (
                  <div className="divide-y divide-slate-100">
                    {visibleExpenses.map(expense => (
                      <article key={expense.id} className="grid gap-1 px-6 py-4 sm:grid-cols-[120px_1fr_auto] sm:items-center">
                        <time className="text-xs font-bold text-slate-500">{expense.incurred_on}</time>
                        <div>
                          <p className="font-bold">{expense.description}</p>
                          <p className="text-xs capitalize text-slate-500">{expense.category}{expense.receipt_reference ? ` · Ref ${expense.receipt_reference}` : ''}</p>
                        </div>
                        <strong className="text-right">{money(Number(expense.amount_ksh))}</strong>
                      </article>
                    ))}
                  </div>
                ) : <p className="px-6 py-8 text-sm text-slate-500">No expense entries for this location yet.</p>}
              </section>
              <p className="text-xs text-slate-500">This is a basic expense ledger and CSV export, not an eTIMS submission or tax-certified report.</p>
            </>
          )}
      </div>
    </main>
  );
}
