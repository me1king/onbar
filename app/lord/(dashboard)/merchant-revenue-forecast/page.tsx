'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, CircleDollarSign, RefreshCw, TrendingUp } from 'lucide-react';
import { merchantBillingPlans } from '@/lib/merchantBilling';
import { buildMerchantRevenueForecast } from '@/lib/merchantRevenueForecast.mjs';

type PlanBreakdown = {
  planId: string;
  planName: string;
  activeMerchants: number;
  contractedMrrKes: number;
  listPriceKes: number;
};

type ForecastData = {
  asOf: string;
  activeMerchantCount: number;
  activeContractedMrrKes: number;
  currentlyPaidPeriodMrrKes: number;
  currentlyPaidMerchantCount: number;
  collectedLast30DaysKes: number;
  planBreakdown: PlanBreakdown[];
  planOptions: Array<{ id: string; name: string; monthlyPriceKes: number }>;
  definitions: {
    activeContractedMrr: string;
    currentlyPaidPeriodMrr: string;
    collectedLast30Days: string;
  };
  error?: string;
};

const money = (value: number) => `KES ${new Intl.NumberFormat('en-KE', {
  maximumFractionDigits: 0
}).format(value)}`;

function forecastMonthLabel(asOf: string, offset: number) {
  const date = new Date(`${asOf}T12:00:00+03:00`);
  date.setDate(1);
  date.setMonth(date.getMonth() + offset);
  return date.toLocaleDateString('en-KE', {
    month: 'long',
    year: 'numeric',
    timeZone: 'Africa/Nairobi'
  });
}

function ForecastChart({ rows, baseline }: {
  rows: Array<{ month: number; totalMrrKes: number }>;
  baseline: number;
}) {
  const width = 900;
  const height = 260;
  const padding = { top: 24, right: 24, bottom: 38, left: 90 };
  const maxValue = Math.max(1, baseline, ...rows.map(row => row.totalMrrKes)) * 1.12;
  const x = (index: number) => padding.left
    + index * (width - padding.left - padding.right) / Math.max(1, rows.length - 1);
  const y = (value: number) => height - padding.bottom
    - value / maxValue * (height - padding.top - padding.bottom);
  const line = rows.map((row, index) => `${index === 0 ? 'M' : 'L'} ${x(index)} ${y(row.totalMrrKes)}`).join(' ');
  const baselineY = y(baseline);
  const labels = [0, 0.5, 1].map(factor => ({
    value: Math.round(maxValue * (1 - factor)),
    y: padding.top + factor * (height - padding.top - padding.bottom)
  }));
  return <div className="mt-5 overflow-x-auto">
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Projected monthly recurring revenue over the next 12 months" className="min-w-[700px] w-full">
      {labels.map(label => <g key={label.y}>
        <line x1={padding.left} x2={width - padding.right} y1={label.y} y2={label.y} stroke="#e2e8f0" strokeDasharray="4 5" />
        <text x={padding.left - 10} y={label.y + 4} textAnchor="end" fill="#64748b" fontSize="11">{new Intl.NumberFormat('en-KE', { notation: 'compact' }).format(label.value)}</text>
      </g>)}
      <line x1={padding.left} x2={width - padding.right} y1={baselineY} y2={baselineY} stroke="#94a3b8" strokeDasharray="6 5" />
      {rows.length > 0 && <path d={line} fill="none" stroke="#d97706" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />}
      {rows.map((row, index) => <g key={row.month}>
        <circle cx={x(index)} cy={y(row.totalMrrKes)} r="5" fill="#d97706" stroke="white" strokeWidth="2" />
        <text x={x(index)} y={height - 12} textAnchor="middle" fill="#64748b" fontSize="11">M{row.month}</text>
      </g>)}
      <text x={padding.left + 5} y={Math.max(padding.top + 10, baselineY - 8)} fill="#64748b" fontSize="10">Current active contracted MRR</text>
    </svg>
  </div>;
}

export default function MerchantRevenueForecastPage() {
  const [data, setData] = useState<ForecastData | null>(null);
  const [monthlyAdds, setMonthlyAdds] = useState<Record<string, number>>(
    Object.fromEntries(merchantBillingPlans.map(plan => [plan.id, 0]))
  );
  const [monthlyChurn, setMonthlyChurn] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/admin/merchant-revenue-forecast', { cache: 'no-store' });
      const result = await response.json() as ForecastData;
      if (!response.ok) throw new Error(result.error || 'Merchant recurring revenue could not be loaded.');
      setData(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Merchant recurring revenue could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const forecast = useMemo(() => {
    if (!data) return [];
    return buildMerchantRevenueForecast({
      currentMrrKes: data.activeContractedMrrKes,
      currentMerchantCount: data.activeMerchantCount,
      newMerchantsPerMonth: monthlyAdds,
      churnRatePercent: monthlyChurn,
      planPrices: Object.fromEntries(data.planOptions.map(plan => [plan.id, plan.monthlyPriceKes])),
      months: 12
    });
  }, [data, monthlyAdds, monthlyChurn]);

  const projectedMrrAt12 = forecast.at(-1)?.totalMrrKes ?? 0;
  const monthlyAddsTotal = Object.values(monthlyAdds).reduce((sum, count) => sum + Number(count || 0), 0);
  const forecastIncrease = projectedMrrAt12 - (data?.activeContractedMrrKes || 0);
  const endMonth = data ? forecastMonthLabel(data.asOf, 12) : 'Month 12';

  return <main className="min-h-screen bg-slate-50 text-slate-900">
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-5 sm:px-6">
        <div className="flex items-center gap-3">
          <Link href="/lord" aria-label="Back to admin dashboard" className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50"><ArrowLeft size={18} /></Link>
          <div>
            <p className="text-xs font-black uppercase tracking-[0.25em] text-primary">Revenue Planning</p>
            <h1 className="mt-1 flex items-center gap-2 text-2xl font-black sm:text-3xl"><TrendingUp size={24} /> Merchant MRR Forecast</h1>
            <p className="mt-1 text-xs text-slate-500">Live subscription baseline plus editable merchant acquisition scenarios.</p>
          </div>
        </div>
        <button type="button" onClick={() => void loadData()} disabled={loading} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"><RefreshCw size={16} /> Refresh</button>
      </div>
    </header>

    <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
      {error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}</div>}
      {loading && !data && <div role="status" className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">Loading subscription and invoice data…</div>}
      {data && <>
        <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><p className="text-xs font-black uppercase tracking-wide text-slate-500">Active approved merchants</p><p className="mt-3 text-3xl font-black">{data.activeMerchantCount.toLocaleString()}</p><p className="mt-1 text-xs text-slate-500">Active subscription enrollment locations</p></article>
          <article className="rounded-2xl border border-amber-200 bg-amber-50 p-5 shadow-sm"><p className="text-xs font-black uppercase tracking-wide text-amber-800">Active contracted MRR</p><p className="mt-3 text-3xl font-black text-amber-950">{money(data.activeContractedMrrKes)}</p><p className="mt-1 text-xs text-amber-800">Recorded active monthly terms, net of discounts</p></article>
          <article className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 shadow-sm"><p className="text-xs font-black uppercase tracking-wide text-emerald-800">Covered by paid invoice today</p><p className="mt-3 text-3xl font-black text-emerald-950">{money(data.currentlyPaidPeriodMrrKes)}</p><p className="mt-1 text-xs text-emerald-800">{data.currentlyPaidMerchantCount} active merchants with a paid current period</p></article>
          <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><p className="text-xs font-black uppercase tracking-wide text-slate-500">Collected in last 30 days</p><p className="mt-3 text-3xl font-black">{money(data.collectedLast30DaysKes)}</p><p className="mt-1 text-xs text-slate-500">Paid subscription invoices; cash history, not MRR</p></article>
        </section>

        <section className="grid gap-5 xl:grid-cols-[minmax(0,1.2fr)_minmax(340px,.8fr)]">
          <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div><h2 className="text-lg font-black">12-month scenario</h2><p className="mt-1 text-sm text-slate-500">If the monthly merchant additions below repeat and your churn assumption holds.</p></div>
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-3 py-1 text-xs font-black text-amber-900"><CircleDollarSign size={14} /> {endMonth}</span>
            </div>
            <ForecastChart rows={forecast} baseline={data.activeContractedMrrKes} />
            <div className="mt-3 flex flex-wrap gap-5 text-xs text-slate-500"><span><span className="mr-2 inline-block h-2 w-2 rounded-full bg-amber-600" />Projected total MRR</span><span><span className="mr-2 inline-block h-0.5 w-4 border-t border-dashed border-slate-400 align-middle" />Current contracted baseline</span></div>
            <div className="mt-5 grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl bg-slate-50 p-4"><p className="text-xs font-bold uppercase text-slate-500">Projected month 12 MRR</p><p className="mt-2 text-2xl font-black">{money(projectedMrrAt12)}</p></div>
              <div className="rounded-xl bg-slate-50 p-4"><p className="text-xs font-bold uppercase text-slate-500">Difference vs today</p><p className="mt-2 text-2xl font-black">{forecastIncrease >= 0 ? '+' : '−'}{money(Math.abs(forecastIncrease))}</p></div>
              <div className="rounded-xl bg-slate-50 p-4"><p className="text-xs font-bold uppercase text-slate-500">Expected active locations</p><p className="mt-2 text-2xl font-black">{forecast.at(-1)?.expectedActiveMerchants ?? data.activeMerchantCount}</p></div>
            </div>
          </article>

          <aside className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-lg font-black">Set your assumptions</h2>
            <p className="mt-1 text-sm text-slate-500">Enter new paying merchants you expect to add each month, by plan.</p>
            <div className="mt-4 space-y-3">{data.planOptions.map(plan => <label key={plan.id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-3">
              <span><span className="block text-sm font-black">{plan.name}</span><span className="text-xs text-slate-500">{money(plan.monthlyPriceKes)} / month at list price</span></span>
              <input aria-label={`${plan.name} new merchants per month`} type="number" min="0" max="10000" step="1" value={monthlyAdds[plan.id] ?? 0} onChange={event => setMonthlyAdds(current => ({ ...current, [plan.id]: Math.max(0, Math.min(10000, Number.parseInt(event.target.value || '0', 10) || 0)) }))} className="h-11 w-24 rounded-lg border border-slate-300 px-3 text-center text-lg font-black" />
            </label>)}</div>
            <label className="mt-5 block text-sm font-bold">Monthly merchant churn assumption
              <span className="mt-1 block text-xs font-normal text-slate-500">Applied to current merchants and new merchants from the following month. Use 0 until you have a defensible estimate.</span>
              <div className="mt-2 flex items-center gap-3"><input type="range" min="0" max="20" step="0.5" value={monthlyChurn} onChange={event => setMonthlyChurn(Number(event.target.value))} className="w-full accent-amber-600" /><span className="w-16 text-right tabular-nums">{monthlyChurn}%</span></div>
            </label>
            <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs leading-5 text-amber-950">
              <strong>Scenario, not a statistical guarantee.</strong> New accounts are assumed to pay full list price from their first month, with no discount, onboarding fee, or payment delay. Churn has no historical baseline here; adjust it before using the forecast for decisions. Existing baseline uses approved merchants’ recorded active terms.
            </div>
          </aside>
        </section>

        <section className="grid gap-5 xl:grid-cols-2">
          <article className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-100 p-5"><h2 className="text-lg font-black">Live subscription mix</h2><p className="mt-1 text-xs text-slate-500">As of {forecastMonthLabel(data.asOf, 0)}</p></div>
            <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-5 py-3">Plan</th><th className="px-5 py-3 text-right">Merchants</th><th className="px-5 py-3 text-right">Contracted MRR</th></tr></thead><tbody className="divide-y divide-slate-100">{data.planBreakdown.map(plan => <tr key={plan.planId}><td className="px-5 py-3 font-bold">{plan.planName}</td><td className="px-5 py-3 text-right tabular-nums">{plan.activeMerchants}</td><td className="px-5 py-3 text-right font-bold tabular-nums">{money(plan.contractedMrrKes)}</td></tr>)}</tbody></table></div>
          </article>
          <article className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-100 p-5"><h2 className="text-lg font-black">Monthly forecast table</h2><p className="mt-1 text-xs text-slate-500">{monthlyAddsTotal} new merchants/month · {monthlyChurn}% monthly churn assumption</p></div>
            <div className="max-h-80 overflow-auto"><table className="w-full text-left text-sm"><thead className="sticky top-0 bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-5 py-3">Month</th><th className="px-5 py-3 text-right">New</th><th className="px-5 py-3 text-right">Projected MRR</th></tr></thead><tbody className="divide-y divide-slate-100">{forecast.map(row => <tr key={row.month}><td className="px-5 py-3 font-bold">{forecastMonthLabel(data.asOf, row.month)}</td><td className="px-5 py-3 text-right tabular-nums">{row.newMerchantsThisMonth}</td><td className="px-5 py-3 text-right font-bold tabular-nums">{money(row.totalMrrKes)}</td></tr>)}</tbody></table></div>
          </article>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
          <h2 className="font-black text-slate-900">Metric definitions and data source</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-5">
            <li><strong>Active contracted MRR:</strong> {data.definitions.activeContractedMrr}</li>
            <li><strong>Paid current period:</strong> {data.definitions.currentlyPaidPeriodMrr}</li>
            <li><strong>Cash collected:</strong> {data.definitions.collectedLast30Days}</li>
            <li><strong>Forecast:</strong> existing MRR plus monthly plan-price cohorts, reduced by the editable churn input. Trial periods, payment failure, discounts on future signups, and one-time onboarding fees are not modeled.</li>
          </ul>
        </section>
      </>}
    </div>
  </main>;
}
