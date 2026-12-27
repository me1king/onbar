'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, BarChart3, CircleDollarSign, Loader2 } from 'lucide-react';
import { merchantSupabase } from '@/lib/merchantSupabaseClient';

type FinanceSnapshot = {
  businessName: string;
  startDate: string;
  endDate: string;
  totals: {
    deliveredSalesKsh: number;
    costOfGoodsKsh: number | null;
    costCoveragePercent: number | null;
    recordedOperatingExpensesKsh: number;
    recordedOperatingProfitEstimateKsh: number | null;
    recordedExpensesKsh: number;
    cashFlowRunRate30dKsh: number;
    deliveredUnits: number;
    missingCostUnits: number;
  };
  locations: Array<{
    applicationId: string;
    locationName: string;
    deliveredSalesKsh: number;
    costOfGoodsKsh: number | null;
    costCoveragePercent: number | null;
    recordedOperatingExpensesKsh: number;
    recordedOperatingProfitEstimateKsh: number | null;
    cashFlowRunRate30dKsh: number;
    missingCostUnits: number;
  }>;
  limitations: string;
};

const money = (amount: number | null) => amount === null
  ? 'Unavailable'
  : new Intl.NumberFormat('en-KE', { style: 'currency', currency: 'KES', maximumFractionDigits: 2 }).format(amount);

function ProfitValue({ value, label }: { value: number | null; label: string }) {
  return (
    <div className="rounded-2xl bg-slate-50 p-4">
      <p className="text-xs font-bold text-slate-500">{label}</p>
      <p className="mt-1 text-xl font-black text-slate-950">{money(value)}</p>
    </div>
  );
}

export default function MerchantBusinessFinancePage() {
  const [snapshot, setSnapshot] = useState<FinanceSnapshot | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        if (!merchantSupabase) throw new Error('Merchant sign-in is not configured.');
        const { data: { session }, error: sessionError } = await merchantSupabase.auth.getSession();
        if (sessionError) throw sessionError;
        if (!session?.access_token) throw new Error('Sign in with the verified Multi-location owner account.');
        const response = await fetch('/api/merchant/business/finance', {
          headers: { Authorization: `Bearer ${session.access_token}` },
          cache: 'no-store'
        });
        const result = await response.json() as FinanceSnapshot & { error?: string };
        if (!response.ok) throw new Error(result.error || 'Consolidated finance could not be loaded.');
        if (active) setSnapshot(result);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Consolidated finance could not be loaded.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, []);

  return (
    <main className="min-h-screen bg-slate-950 px-4 py-8 text-white sm:px-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <header>
          <Link href="/merchant/business" className="mb-3 inline-flex items-center gap-2 text-sm font-bold text-emerald-300 hover:underline">
            <ArrowLeft size={16} /> Business locations
          </Link>
          <div className="flex items-center gap-3">
            <BarChart3 className="text-emerald-300" size={28} />
            <div>
              <p className="text-xs font-black uppercase tracking-[0.2em] text-emerald-300">Multi-location reporting</p>
              <h1 className="mt-1 text-3xl font-black">Consolidated finance</h1>
            </div>
          </div>
          {snapshot && <p className="mt-2 text-sm text-slate-300">{snapshot.businessName} · {snapshot.startDate} through {snapshot.endDate}</p>}
        </header>

        {error && <p role="alert" className="rounded-xl border border-rose-400/30 bg-rose-500/10 p-4 text-sm text-rose-100">{error}</p>}
        {loading && <div className="flex items-center gap-3 rounded-2xl bg-white/5 p-6 text-sm text-slate-300"><Loader2 className="animate-spin" size={18} />Loading branch records…</div>}
        {snapshot && (
          <>
            <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <ProfitValue label="Delivered traced sales · 30 days" value={snapshot.totals.deliveredSalesKsh} />
              <ProfitValue label="Recorded cost of goods" value={snapshot.totals.costOfGoodsKsh} />
              <ProfitValue label="Recorded operating profit estimate" value={snapshot.totals.recordedOperatingProfitEstimateKsh} />
              <ProfitValue label="Sales less all recorded expenses · run-rate" value={snapshot.totals.cashFlowRunRate30dKsh} />
            </section>
            <section className="rounded-2xl border border-white/10 bg-white/5 p-5">
              <div className="flex items-center gap-2"><CircleDollarSign className="text-emerald-300" size={19} /><h2 className="font-black">Branch breakdown</h2></div>
              <div className="mt-4 divide-y divide-white/10">
                {snapshot.locations.map(location => (
                  <article key={location.applicationId} className="grid gap-3 py-4 sm:grid-cols-2 lg:grid-cols-4">
                    <div><h3 className="font-bold">{location.locationName}</h3><p className="mt-1 text-xs text-slate-400">{location.missingCostUnits ? `${location.missingCostUnits} sold unit(s) lack recorded cost` : `Cost coverage ${location.costCoveragePercent ?? 0}%`}</p></div>
                    <ProfitValue label="Delivered sales" value={location.deliveredSalesKsh} />
                    <ProfitValue label="Recorded operating profit estimate" value={location.recordedOperatingProfitEstimateKsh} />
                    <ProfitValue label="Sales less recorded expenses" value={location.cashFlowRunRate30dKsh} />
                  </article>
                ))}
              </div>
            </section>
            <p className="rounded-2xl border border-amber-300/20 bg-amber-400/10 p-4 text-xs leading-5 text-amber-100">{snapshot.limitations}</p>
          </>
        )}
      </div>
    </main>
  );
}
