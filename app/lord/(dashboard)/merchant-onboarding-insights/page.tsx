'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, BarChart3, CircleDollarSign, Clock3, Loader2, RefreshCcw, Save, Store } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';

type Campaign = {
  source: string;
  campaign: string;
  eligibilitySessions: number;
  applicationStarts: number;
  consentedSubmissions: number;
  attributedApplications: number;
  approvedMerchants: number;
  paidRevenueKes: number;
  spendKes: number | null;
  spendPeriod: { start: string; end: string } | null;
  costPerAttributedApplicationKes: number | null;
  paidRevenueToSpendRatio: number | null;
};

type PricingOutcome = {
  plan: string;
  monthlyFeeKes: number;
  onboardingFeeKes: number;
  monthlyDiscountPercent: number;
  trialDays: number;
  offerCount: number;
  acceptedCount: number;
  statuses: Record<string, number>;
  paidInvoiceCount: number;
  paidRevenueKes: number;
  paidEnrollmentCount: number;
};

type FunnelSummary = {
  days: number;
  funnel: {
    eligibilitySessions?: number;
    requirementsViewed?: number;
    applicationStarts?: number;
    draftSaves?: number;
    applicationSubmissions?: number;
    medianMinutesToSubmit?: number | null;
    stageMedianMinutes?: Record<string, number>;
  };
  applicationOutcomes: {
    submitted: number;
    byStatus: Record<string, number>;
    deliveredMerchants: number;
    medianMinutesToFirstDeliveredOrder: number | null;
    sampleSizeLimited: boolean;
  };
  campaigns: Campaign[];
  pricingOutcomes: PricingOutcome[];
  pricingSampleLimited: boolean;
};

const emptySpend = {
  source: '',
  campaignName: '',
  spendKes: '',
  periodStart: '',
  periodEnd: ''
};

function money(value: number | null) {
  return value == null ? 'Not set' : `KES ${Math.round(value).toLocaleString('en-KE')}`;
}

function rate(numerator: number | undefined, denominator: number | undefined) {
  if (!numerator || !denominator) return '—';
  return `${Math.round(numerator / denominator * 100)}%`;
}

function StatCard({ label, value, detail, icon: Icon }: {
  label: string;
  value: string | number;
  detail: string;
  icon: typeof Store;
}) {
  return (
    <Card className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-slate-500">{label}</p>
          <p className="mt-2 text-2xl font-black text-slate-950">{value}</p>
          <p className="mt-1 text-xs leading-5 text-slate-500">{detail}</p>
        </div>
        <Icon size={20} className="shrink-0 text-indigo-700" aria-hidden="true" />
      </div>
    </Card>
  );
}

export default function MerchantOnboardingInsightsPage() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<FunnelSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [spend, setSpend] = useState(emptySpend);

  const load = useCallback(async (isRefresh = false) => {
    setError('');
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    try {
      const response = await fetch(`/api/admin/merchant-onboarding-funnel?days=${days}`, { cache: 'no-store' });
      const result = await response.json() as FunnelSummary & { error?: string };
      if (!response.ok) throw new Error(result.error || 'Merchant onboarding analytics could not be loaded.');
      setData(result);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Merchant onboarding analytics could not be loaded.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [days]);

  useEffect(() => { void load(); }, [load]);

  async function saveSpend(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setMessage('');
    setSaving(true);
    try {
      const response = await fetch('/api/admin/merchant-onboarding-funnel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_campaign_spend',
          source: spend.source.trim(),
          campaignName: spend.campaignName.trim(),
          spendKes: Number(spend.spendKes),
          periodStart: spend.periodStart,
          periodEnd: spend.periodEnd
        })
      });
      const result = await response.json() as { saved?: boolean; error?: string };
      if (!response.ok || !result.saved) throw new Error(result.error || 'Campaign spend could not be saved.');
      setMessage('Campaign spend saved.');
      setSpend(emptySpend);
      await load(true);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Campaign spend could not be saved.');
    } finally {
      setSaving(false);
    }
  }

  const funnel = data?.funnel || {};
  const outcomes = data?.applicationOutcomes;
  const approved = outcomes?.byStatus.approved || 0;
  const stages = [
    { key: 'business', label: 'Business details' },
    { key: 'contact_area', label: 'Contact & area' },
    { key: 'operations', label: 'Operations' },
    { key: 'goods_docs', label: 'Goods & documents' },
    { key: 'alcohol_account', label: 'Alcohol: account & shop' },
    { key: 'alcohol_identity', label: 'Alcohol: identity' },
    { key: 'alcohol_location', label: 'Alcohol: location' },
    { key: 'alcohol_licences', label: 'Alcohol: licences' },
    { key: 'alcohol_payments', label: 'Alcohol: payments' },
    { key: 'alcohol_products', label: 'Alcohol: products' },
    { key: 'alcohol_rules', label: 'Alcohol: rules' },
    { key: 'alcohol_review', label: 'Alcohol: review' }
  ];

  return (
    <main className="mx-auto max-w-7xl space-y-6 p-4 pb-24 sm:p-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Link href="/lord/merchants" className="mb-4 inline-flex items-center gap-2 text-sm font-semibold text-slate-600 hover:text-slate-950">
            <ArrowLeft size={16} /> Merchant applications
          </Link>
          <p className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.2em] text-indigo-700">
            <BarChart3 size={15} /> Growth reporting
          </p>
          <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-950">Merchant onboarding funnel</h1>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">
            See where applicants pause, how quickly approved shops reach a delivered order, and which tagged campaigns are producing paid merchant revenue.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select aria-label="Reporting period" value={days} onChange={event => setDays(Number(event.target.value))}
            className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold">
            <option value={30}>Last 30 days</option>
            <option value={60}>Last 60 days</option>
            <option value={90}>Last 90 days</option>
          </select>
          <Button type="button" variant="outline" onClick={() => void load(true)} disabled={loading || refreshing}>
            <RefreshCcw size={15} className={`mr-2 ${refreshing ? 'animate-spin' : ''}`} /> Refresh
          </Button>
        </div>
      </header>

      {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm font-semibold text-rose-800">{error}</p>}
      {message && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-semibold text-emerald-800">{message}</p>}

      {loading && !data ? (
        <Card className="flex items-center gap-3 rounded-2xl p-6 text-sm text-slate-600">
          <Loader2 className="animate-spin" size={18} /> Loading aggregate merchant outcomes…
        </Card>
      ) : data && (
        <>
          {outcomes?.sampleSizeLimited && (
            <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              Application outcome counts reached the reporting query limit. Treat these totals as a lower bound.
            </p>
          )}
          {data.pricingSampleLimited && (
            <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              Pilot offer or paid-invoice rows reached the reporting query limit. Treat pricing and paid-cash totals as lower bounds.
            </p>
          )}
          <section aria-label="Funnel summary" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Eligibility starts" value={funnel.eligibilitySessions || 0} detail="Opted-in onboarding sessions" icon={Store} />
            <StatCard label="Application starts" value={funnel.applicationStarts || 0} detail={`${rate(funnel.applicationStarts, funnel.eligibilitySessions)} of eligibility sessions`} icon={BarChart3} />
            <StatCard label="Applications submitted" value={outcomes?.submitted || 0} detail={`${rate(funnel.applicationSubmissions, funnel.applicationStarts)} of opted-in starts`} icon={CircleDollarSign} />
            <StatCard label="First delivered order" value={outcomes?.deliveredMerchants || 0} detail={outcomes?.medianMinutesToFirstDeliveredOrder == null ? 'Median time unavailable for this period' : `Median ${Math.round(outcomes.medianMinutesToFirstDeliveredOrder / 60)} hours from submission`} icon={Clock3} />
          </section>

          <section className="grid gap-4 lg:grid-cols-[1.2fr_0.8fr]">
            <Card className="rounded-2xl border border-slate-200 p-5 shadow-sm">
              <h2 className="text-lg font-black text-slate-950">Application progress</h2>
              <p className="mt-1 text-sm text-slate-600">Step-level funnel events are recorded only after the applicant opts into onboarding analytics.</p>
              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl bg-slate-50 p-4">
                  <p className="text-xs font-bold uppercase text-slate-500">Requirements viewed</p>
                  <p className="mt-1 text-2xl font-black">{funnel.requirementsViewed || 0}</p>
                </div>
                <div className="rounded-xl bg-slate-50 p-4">
                  <p className="text-xs font-bold uppercase text-slate-500">Drafts saved</p>
                  <p className="mt-1 text-2xl font-black">{funnel.draftSaves || 0}</p>
                </div>
                <div className="rounded-xl bg-slate-50 p-4">
                  <p className="text-xs font-bold uppercase text-slate-500">Median time to submit</p>
                  <p className="mt-1 text-2xl font-black">{funnel.medianMinutesToSubmit == null ? '—' : `${funnel.medianMinutesToSubmit} min`}</p>
                </div>
                <div className="rounded-xl bg-slate-50 p-4">
                  <p className="text-xs font-bold uppercase text-slate-500">Approved applications</p>
                  <p className="mt-1 text-2xl font-black">{approved}</p>
                  <p className="mt-1 text-xs text-slate-500">Current status among applications submitted in this period</p>
                </div>
              </div>
              <div className="mt-5 space-y-2">
                {stages.map(stage => {
                  const duration = funnel.stageMedianMinutes?.[stage.key];
                  return (
                    <div key={stage.key} className="flex items-center justify-between rounded-lg border border-slate-100 px-3 py-2 text-sm">
                      <span className="font-semibold text-slate-700">{stage.label}</span>
                      <span className="text-slate-500">{duration == null ? 'No timing sample' : `Median ${duration} min`}</span>
                    </div>
                  );
                })}
              </div>
            </Card>
            <Card className="rounded-2xl border border-slate-200 p-5 shadow-sm">
              <h2 className="text-lg font-black text-slate-950">Application outcomes</h2>
              <p className="mt-1 text-sm text-slate-600">Operational application status counts do not require analytics consent.</p>
              <div className="mt-4 space-y-2">
                {Object.entries(outcomes?.byStatus || {}).sort(([left], [right]) => left.localeCompare(right)).map(([status, count]) => (
                  <div key={status} className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm">
                    <span className="font-semibold capitalize text-slate-700">{status.replaceAll('_', ' ')}</span>
                    <span className="font-black text-slate-950">{count}</span>
                  </div>
                ))}
                {!Object.keys(outcomes?.byStatus || {}).length && <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-500">No submissions in this period.</p>}
              </div>
            </Card>
          </section>

          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-100 p-5">
              <h2 className="text-lg font-black text-slate-950">Campaign acquisition and revenue</h2>
              <p className="mt-1 text-sm leading-5 text-slate-600">
                Campaign attribution appears only for applicants who opted into analytics. Enter spend from the ad platform for a matching source/campaign key and date range. Paid revenue is recorded merchant subscription/pilot invoice cash, not profit or proof of causal lift.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[940px] text-left text-sm">
                <thead className="bg-slate-50 text-[10px] font-black uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Campaign</th>
                    <th className="px-4 py-3">Sessions</th>
                    <th className="px-4 py-3">Attributed apps</th>
                    <th className="px-4 py-3">Approved</th>
                    <th className="px-4 py-3">Paid revenue</th>
                    <th className="px-4 py-3">Spend</th>
                    <th className="px-4 py-3">Cost / app</th>
                    <th className="px-4 py-3">Revenue / spend</th>
                  </tr>
                </thead>
                <tbody>
                  {(data.campaigns || []).map(campaign => (
                    <tr key={`${campaign.source}:${campaign.campaign}`} className="border-t border-slate-100">
                      <td className="px-4 py-3 font-semibold">{campaign.source} / {campaign.campaign}</td>
                      <td className="px-4 py-3">{campaign.eligibilitySessions}</td>
                      <td className="px-4 py-3">{campaign.attributedApplications}</td>
                      <td className="px-4 py-3">{campaign.approvedMerchants}</td>
                      <td className="px-4 py-3">{money(campaign.paidRevenueKes)}</td>
                      <td className="px-4 py-3">{money(campaign.spendKes)}</td>
                      <td className="px-4 py-3">{money(campaign.costPerAttributedApplicationKes)}</td>
                      <td className="px-4 py-3">{campaign.paidRevenueToSpendRatio == null ? '—' : `${campaign.paidRevenueToSpendRatio}×`}</td>
                    </tr>
                  ))}
                  {!data.campaigns?.length && <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-500">No consented campaign attribution in this period.</td></tr>}
                </tbody>
              </table>
            </div>
            <form onSubmit={saveSpend} className="grid gap-3 border-t border-slate-100 bg-slate-50 p-4 sm:grid-cols-2 lg:grid-cols-6">
              <label className="text-xs font-bold text-slate-600">Source key
                <input required pattern="[A-Za-z0-9_.-]{1,60}" maxLength={60} value={spend.source} onChange={event => setSpend({ ...spend, source: event.target.value })} placeholder="instagram" className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm" />
              </label>
              <label className="text-xs font-bold text-slate-600">Campaign key
                <input required pattern="[A-Za-z0-9_.-]{1,100}" maxLength={100} value={spend.campaignName} onChange={event => setSpend({ ...spend, campaignName: event.target.value })} placeholder="nairobi-launch" className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm" />
              </label>
              <label className="text-xs font-bold text-slate-600">Actual spend (KES)
                <input required type="number" min="0" max="1000000000" step="0.01" value={spend.spendKes} onChange={event => setSpend({ ...spend, spendKes: event.target.value })} className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm" />
              </label>
              <label className="text-xs font-bold text-slate-600">Spend period start
                <input required type="date" value={spend.periodStart} onChange={event => setSpend({ ...spend, periodStart: event.target.value })} className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm" />
              </label>
              <label className="text-xs font-bold text-slate-600">Spend period end
                <input required type="date" min={spend.periodStart || undefined} value={spend.periodEnd} onChange={event => setSpend({ ...spend, periodEnd: event.target.value })} className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm" />
              </label>
              <Button type="submit" disabled={saving} className="mt-auto h-10">
                {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                Save spend
              </Button>
            </form>
          </section>
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-100 p-5">
              <h2 className="text-lg font-black text-slate-950">Pilot pricing terms and outcomes</h2>
              <p className="mt-1 text-sm leading-5 text-slate-600">
                Offers for applications submitted in this reporting period are grouped by quoted plan and terms. Acceptance is based on the merchant acceptance timestamp; paid invoice cash is cumulative for those offers, not profit or causal evidence.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1050px] text-left text-sm">
                <thead className="bg-slate-50 text-[10px] font-black uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Plan and terms</th>
                    <th className="px-4 py-3">Offers</th>
                    <th className="px-4 py-3">Accepted</th>
                    <th className="px-4 py-3">Status mix</th>
                    <th className="px-4 py-3">Offers with paid invoices</th>
                    <th className="px-4 py-3">Paid invoices</th>
                    <th className="px-4 py-3">Paid cash to date</th>
                  </tr>
                </thead>
                <tbody>
                  {data.pricingOutcomes.map((outcome, index) => (
                    <tr key={`${outcome.plan}:${outcome.monthlyFeeKes}:${outcome.onboardingFeeKes}:${outcome.monthlyDiscountPercent}:${outcome.trialDays}:${index}`} className="border-t border-slate-100 align-top">
                      <td className="px-4 py-3">
                        <p className="font-bold capitalize">{outcome.plan.replaceAll('_', ' ')}</p>
                        <p className="mt-1 text-xs text-slate-500">{money(outcome.monthlyFeeKes)}/month · {money(outcome.onboardingFeeKes)} onboarding</p>
                        <p className="text-xs text-slate-500">{outcome.monthlyDiscountPercent}% monthly discount · {outcome.trialDays} trial days</p>
                      </td>
                      <td className="px-4 py-3">{outcome.offerCount}</td>
                      <td className="px-4 py-3">{outcome.acceptedCount}</td>
                      <td className="px-4 py-3">
                        {Object.entries(outcome.statuses).sort(([left], [right]) => left.localeCompare(right)).map(([status, count]) => (
                          <span key={status} className="mr-2 inline-block whitespace-nowrap text-xs text-slate-600">{status}: {count}</span>
                        ))}
                      </td>
                      <td className="px-4 py-3">{outcome.paidEnrollmentCount}</td>
                      <td className="px-4 py-3">{outcome.paidInvoiceCount}</td>
                      <td className="px-4 py-3 font-semibold">{money(outcome.paidRevenueKes)}</td>
                    </tr>
                  ))}
                  {!data.pricingOutcomes.length && (
                    <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-500">No pilot offers for applications submitted in this period.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
          <p className="text-xs leading-5 text-slate-500">
            This is a directional cohort report, not a randomized pricing experiment. Offer terms and paid subscription outcomes are also available in Merchant pilot &amp; billing controls. Do not compare campaigns unless their spend and reporting periods match.
          </p>
        </>
      )}
    </main>
  );
}
