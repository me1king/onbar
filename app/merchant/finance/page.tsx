'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { merchantSupabase } from '@/lib/merchantSupabaseClient';

type Location = { id: string; business_name: string; trading_name: string | null };
type DailyAmount = { date: string; amountKsh: number };
type Forecast = {
  windowDays: number;
  startDate: string;
  endDate: string;
  salesDays: number;
  expenseDays: number;
  deliveredSalesKsh: number;
  recordedExpensesKsh: number;
  historicalNetKsh: number;
  averageDailySalesKsh: number;
  averageDailyExpensesKsh: number;
  projectedSales30dKsh: number;
  projectedExpenses30dKsh: number;
  projectedNet30dKsh: number;
  dailySales: DailyAmount[];
  dailyExpenses: DailyAmount[];
};
type OperatingProfit = {
  revenueKsh: number;
  grossProfitKsh: number | null;
  operatingExpensesKsh: number | null;
  operatingProfitEstimateKsh: number | null;
  costCoveragePercent: number | null;
  missingCostUnits: number;
};

const money = (amount: number | null) => amount === null ? 'Unavailable' : new Intl.NumberFormat('en-KE', {
  style: 'currency',
  currency: 'KES',
  maximumFractionDigits: 0
}).format(Number(amount) || 0);

export default function MerchantFinancePage() {
  const [token, setToken] = useState('');
  const [locations, setLocations] = useState<Location[]>([]);
  const [applicationId, setApplicationId] = useState('');
  const [forecast, setForecast] = useState<Forecast | null>(null);
  const [operatingProfit, setOperatingProfit] = useState<OperatingProfit | null>(null);
  const [note, setNote] = useState('');
  const [profitNote, setProfitNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadForecast = useCallback(async (accessToken: string, preferredLocationId = '') => {
    const query = preferredLocationId ? `?applicationId=${encodeURIComponent(preferredLocationId)}` : '';
    const response = await fetch(`/api/merchant/cash-flow${query}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store'
    });
    const result = await response.json() as {
      locations?: Location[];
      selectedLocation?: Location | null;
      forecast?: Forecast | null;
      operatingProfit?: OperatingProfit | null;
      note?: string;
      profitNote?: string;
      error?: string;
    };
    if (!response.ok) throw new Error(result.error || 'Could not load the cash-flow forecast.');
    const nextLocations = result.locations || [];
    setLocations(nextLocations);
    setApplicationId(result.selectedLocation?.id || nextLocations[0]?.id || '');
    setForecast(result.forecast || null);
    setOperatingProfit(result.operatingProfit || null);
    setNote(result.note || '');
    setProfitNote(result.profitNote || '');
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
        await loadForecast(session.access_token);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not load the cash-flow forecast.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void initialize();
    return () => { active = false; };
  }, [loadForecast]);

  const recentDays = useMemo(() => {
    if (!forecast) return [];
    const expensesByDate = new Map(forecast.dailyExpenses.map(day => [day.date, day.amountKsh]));
    return forecast.dailySales.slice(-14).map(day => ({
      ...day,
      expenseKsh: expensesByDate.get(day.date) || 0
    }));
  }, [forecast]);
  const maxDailyAmount = Math.max(1, ...recentDays.flatMap(day => [day.amountKsh, day.expenseKsh]));

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 text-slate-950 sm:px-8">
      <div className="mx-auto max-w-6xl space-y-7">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.2em] text-emerald-700">Growth merchant tools</p>
            <h1 className="mt-2 text-3xl font-black">Cash-flow forecast</h1>
            <p className="mt-2 max-w-2xl text-sm text-slate-600">A simple 30-day run rate based on delivered sales assigned to your location and expenses you recorded.</p>
          </div>
          <nav className="flex flex-wrap gap-2">
            <Link href="/merchant/insights" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold">Sales closeout</Link>
            <Link href="/merchant/expenses" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold">Expense ledger</Link>
            <Link href="/merchant/procurement" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold">Supplier orders</Link>
            <Link href="/merchant/billing" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold">Plans</Link>
          </nav>
        </header>

        {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}</p>}
        {loading ? <section className="rounded-2xl bg-white p-6 text-slate-600">Loading cash-flow records…</section>
          : locations.length === 0 ? <section className="rounded-2xl bg-white p-8 text-slate-600">No approved business location is linked to this account.</section>
            : forecast && (
              <>
                <label className="grid max-w-xl gap-2 text-sm font-bold">Business location
                  <select value={applicationId} onChange={event => {
                    const locationId = event.target.value;
                    setApplicationId(locationId);
                    setForecast(null);
                    setLoading(true);
                    setError('');
                    void loadForecast(token, locationId)
                      .catch(cause => setError(cause instanceof Error ? cause.message : 'Could not refresh the forecast.'))
                      .finally(() => setLoading(false));
                  }} className="h-11 rounded-lg border border-slate-300 bg-white px-3">
                    {locations.map(location => <option key={location.id} value={location.id}>{location.trading_name || location.business_name}</option>)}
                  </select>
                </label>

                <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                  {[
                    ['Delivered sales · 30 days', forecast.deliveredSalesKsh],
                    ['Recorded expenses · 30 days', forecast.recordedExpensesKsh],
                    ['Sales less recorded expenses · 30 days', forecast.historicalNetKsh],
                    ['Recorded operating profit estimate', operatingProfit?.operatingProfitEstimateKsh ?? null],
                    ['Sales less expenses · run-rate', forecast.projectedNet30dKsh]
                  ].map(([label, amount]) => (
                    <article key={label} className="rounded-2xl border border-slate-200 bg-white p-5">
                      <p className="text-xs font-bold uppercase tracking-wide text-slate-500">{label}</p>
                      <p className="mt-2 text-2xl font-black">{money(typeof amount === 'number' ? amount : null)}</p>
                    </article>
                  ))}
                </section>

                <section className="grid gap-6 lg:grid-cols-[1.3fr_0.7fr]">
                  <div className="rounded-2xl border border-slate-200 bg-white p-6">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <h2 className="text-lg font-black">Recent daily activity</h2>
                      <div className="flex gap-4 text-xs font-bold text-slate-600">
                        <span><i className="mr-2 inline-block h-2.5 w-2.5 rounded-sm bg-emerald-600" />Sales</span>
                        <span><i className="mr-2 inline-block h-2.5 w-2.5 rounded-sm bg-amber-500" />Expenses</span>
                      </div>
                    </div>
                    <div className="mt-5 grid grid-cols-[repeat(7,minmax(0,1fr))] gap-2 sm:grid-cols-[repeat(14,minmax(0,1fr))]">
                      {recentDays.map(day => (
                        <div key={day.date} className="min-w-0 text-center">
                          <div className="flex h-36 items-end justify-center gap-1">
                            <span title={`Sales ${money(day.amountKsh)}`} className="w-2 rounded-t bg-emerald-600" style={{ height: `${Math.max(3, day.amountKsh / maxDailyAmount * 100)}%` }} />
                            <span title={`Expenses ${money(day.expenseKsh)}`} className="w-2 rounded-t bg-amber-500" style={{ height: `${Math.max(3, day.expenseKsh / maxDailyAmount * 100)}%` }} />
                          </div>
                          <time className="mt-2 block text-[10px] text-slate-500">{day.date.slice(5)}</time>
                        </div>
                      ))}
                    </div>
                    <p className="mt-4 text-xs text-slate-500">Recorded sales on {forecast.salesDays} day(s) and recorded expenses on {forecast.expenseDays} day(s) of the last 30.</p>
                  </div>
                  <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6">
                    <h2 className="text-lg font-black">Run-rate estimate</h2>
                    <div className="space-y-3 text-sm">
                      <div className="flex justify-between gap-4"><span className="text-slate-600">Projected delivered sales</span><strong>{money(forecast.projectedSales30dKsh)}</strong></div>
                      <div className="flex justify-between gap-4"><span className="text-slate-600">Projected recorded expenses</span><strong>{money(forecast.projectedExpenses30dKsh)}</strong></div>
                      <div className="flex justify-between gap-4 border-t border-slate-100 pt-3"><span className="font-bold">Estimated net</span><strong>{money(forecast.projectedNet30dKsh)}</strong></div>
                    </div>
                    <p className="rounded-xl bg-amber-50 p-3 text-xs leading-5 text-amber-950">{note}</p>
                    <p className="rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-600">{profitNote}</p>
                    {operatingProfit && <p className="text-xs text-slate-500">
                      Cost coverage: {operatingProfit.costCoveragePercent ?? 0}%{operatingProfit.missingCostUnits ? ` · ${operatingProfit.missingCostUnits} sold unit(s) lack recorded cost, so the estimate is withheld.` : ''}
                    </p>}
                    <Link href="/merchant/expenses" className="inline-flex rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-bold text-white">Update recorded expenses</Link>
                  </div>
                </section>
              </>
            )}
      </div>
    </main>
  );
}
