'use client';

import * as React from 'react';
import { Check, Clipboard, Link2, Loader2, Megaphone, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { formatPrice } from '@/lib/utils';
import { buildCampaignTrackingLink } from '@/lib/campaignAttribution.mjs';

interface CampaignMetrics {
  source: string;
  medium: string;
  campaign: string;
  sessions: number;
  convertedSessions: number;
  orders: number;
  revenue: number;
  spend: number;
  roas: number | null;
}

interface CampaignPerformanceResponse {
  windowDays: number;
  windowStart: string;
  windowEnd: string;
  minimumAudience: number;
  truncated: boolean;
  canManageSpend: boolean;
  campaigns: CampaignMetrics[];
  totals: {
    sessions: number;
    convertedSessions: number;
    orders: number;
    revenue: number;
    spend: number;
    roas: number | null;
  };
  error?: string;
}

function currentDate() {
  return new Date().toISOString().slice(0, 10);
}

export default function CampaignPerformance() {
  const [data, setData] = React.useState<CampaignPerformanceResponse | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [saveError, setSaveError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [source, setSource] = React.useState('meta_ads');
  const [medium, setMedium] = React.useState('paid_social');
  const [campaign, setCampaign] = React.useState('summer_launch');
  const [content, setContent] = React.useState('');
  const [destination, setDestination] = React.useState('/find-your-pour');
  const [spend, setSpend] = React.useState('');
  const [periodStart, setPeriodStart] = React.useState(currentDate);
  const [periodEnd, setPeriodEnd] = React.useState(currentDate);
  const [trackingLink, setTrackingLink] = React.useState('');
  const [copied, setCopied] = React.useState(false);

  const load = React.useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const response = await fetch('/api/admin/customer-intelligence/campaigns', { cache: 'no-store' });
      const result = await response.json() as CampaignPerformanceResponse;
      if (!response.ok) throw new Error(result.error || 'Campaign performance could not be loaded.');
      setData(result);
    } catch (error) {
      console.error('[CampaignPerformance] Load failed:', error);
      setData(null);
      setLoadError(error instanceof Error ? error.message : 'Campaign performance could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => { void load(); }, [load]);

  const generateLink = () => {
    setSaveError(null);
    setCopied(false);
    try {
      setTrackingLink(buildCampaignTrackingLink({
        origin: window.location.origin,
        destination,
        source,
        medium,
        campaign,
        content
      }));
    } catch (error) {
      setTrackingLink('');
      setSaveError(error instanceof Error ? error.message : 'Campaign link could not be created.');
    }
  };

  const copyLink = async () => {
    if (!trackingLink) return;
    try {
      await navigator.clipboard.writeText(trackingLink);
      setCopied(true);
    } catch (error) {
      console.error('[CampaignPerformance] Could not copy tracking link:', error);
      setSaveError('The link is ready, but your browser did not allow clipboard access. Select and copy it manually.');
    }
  };

  const saveSpend = async () => {
    setSaving(true);
    setSaveError(null);
    try {
      const response = await fetch('/api/admin/customer-intelligence/campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source,
          medium,
          campaign,
          spend_ksh: spend,
          period_start: periodStart,
          period_end: periodEnd
        })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Campaign spend could not be saved.');
      setSpend('');
      await load();
    } catch (error) {
      console.error('[CampaignPerformance] Save failed:', error);
      setSaveError(error instanceof Error ? error.message : 'Campaign spend could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="min-w-0 rounded-3xl border-slate-100 bg-white p-5 shadow-sm sm:p-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.18em] text-primary">
            <Megaphone size={14} /> Email, social, and ads
          </p>
          <h2 className="mt-2 text-lg font-black text-slate-900">Campaigns that lead to orders</h2>
          <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-600">
            Compare email, social, paid ads, and creator links using consented last-touch sessions and paid, delivered, or completed orders. This is directional attribution—not proof of causal lift or profit.
          </p>
        </div>
        <Button onClick={() => void load()} disabled={loading} variant="outline" className="h-10 shrink-0 rounded-xl">
          {loading ? <Loader2 size={15} className="mr-2 animate-spin" /> : <RefreshCw size={15} className="mr-2" />}
          Refresh
        </Button>
      </div>

      <div className="mt-5 grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { label: 'Attributed revenue', value: formatPrice(data?.totals.revenue || 0) },
          { label: 'Recorded campaign spend', value: formatPrice(data?.totals.spend || 0) },
          { label: 'Paid / fulfilled orders', value: (data?.totals.orders || 0).toLocaleString() },
          { label: 'Directional ROAS', value: data?.totals.roas === null || data?.totals.roas === undefined ? 'Unavailable' : `${data.totals.roas.toFixed(2)}×` }
        ].map(metric => (
          <div key={metric.label} className="min-w-0 rounded-2xl bg-slate-50 p-4">
            <p className="break-words text-[9px] font-black uppercase tracking-widest text-slate-400">{metric.label}</p>
            <p className="mt-2 break-words text-xl font-black text-slate-900">{metric.value}</p>
          </div>
        ))}
      </div>

      {loadError && (
        <p role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{loadError}</p>
      )}
      {data?.truncated && (
        <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          The reporting limit was reached; these results may be incomplete.
        </p>
      )}

      {data?.canManageSpend && (
        <div className="mt-6 grid min-w-0 gap-5 xl:grid-cols-2">
          <div className="min-w-0 rounded-2xl border border-slate-100 p-4 sm:p-5">
            <h3 className="flex items-center gap-2 text-sm font-black text-slate-900"><Link2 size={16} /> Create a tracking link</h3>
            <p className="mt-1 text-xs leading-relaxed text-slate-500">Use the same source, medium, and campaign labels for the ad or creator and its spend entry.</p>
            <div className="mt-4 grid min-w-0 gap-3 sm:grid-cols-2">
              <label className="min-w-0 text-xs font-bold text-slate-600">Source
                <input value={source} onChange={event => setSource(event.target.value)} maxLength={80} className="mt-1 h-10 w-full min-w-0 rounded-xl border border-slate-200 px-3 text-sm text-slate-900" placeholder="creator_jane or meta_ads" />
              </label>
              <label className="min-w-0 text-xs font-bold text-slate-600">Medium
                <input value={medium} onChange={event => setMedium(event.target.value)} maxLength={60} className="mt-1 h-10 w-full min-w-0 rounded-xl border border-slate-200 px-3 text-sm text-slate-900" placeholder="creator or paid_social" />
              </label>
              <label className="min-w-0 text-xs font-bold text-slate-600">Campaign
                <input value={campaign} onChange={event => setCampaign(event.target.value)} maxLength={120} className="mt-1 h-10 w-full min-w-0 rounded-xl border border-slate-200 px-3 text-sm text-slate-900" placeholder="summer_launch" />
              </label>
              <label className="min-w-0 text-xs font-bold text-slate-600">Creative label (optional)
                <input value={content} onChange={event => setContent(event.target.value)} maxLength={120} className="mt-1 h-10 w-full min-w-0 rounded-xl border border-slate-200 px-3 text-sm text-slate-900" placeholder="story_a" />
              </label>
              <label className="min-w-0 text-xs font-bold text-slate-600 sm:col-span-2">Landing path
                <input value={destination} onChange={event => setDestination(event.target.value)} maxLength={200} className="mt-1 h-10 w-full min-w-0 rounded-xl border border-slate-200 px-3 text-sm text-slate-900" placeholder="/find-your-pour" />
              </label>
            </div>
            <Button onClick={generateLink} variant="outline" className="mt-4 h-10 rounded-xl">Generate link</Button>
            {trackingLink && (
              <div className="mt-3 flex min-w-0 flex-col gap-2 sm:flex-row">
                <input readOnly value={trackingLink} aria-label="Generated campaign tracking link" className="h-10 min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700" />
                <Button onClick={() => void copyLink()} variant="outline" className="h-10 shrink-0 rounded-xl">
                  {copied ? <Check size={15} className="mr-2" /> : <Clipboard size={15} className="mr-2" />}
                  {copied ? 'Copied' : 'Copy'}
                </Button>
              </div>
            )}
          </div>

          <div className="min-w-0 rounded-2xl border border-slate-100 p-4 sm:p-5">
            <h3 className="text-sm font-black text-slate-900">Record campaign spend</h3>
            <p className="mt-1 text-xs leading-relaxed text-slate-500">Saving the same labels and date range updates that spend record.</p>
            <label className="mt-4 block text-xs font-bold text-slate-600">Spend (KSh)
              <input type="number" min="0" max="100000000" step="0.01" value={spend} onChange={event => setSpend(event.target.value)} className="mt-1 h-10 w-full min-w-0 rounded-xl border border-slate-200 px-3 text-sm text-slate-900" placeholder="25000" />
            </label>
            <div className="mt-3 grid min-w-0 gap-3 sm:grid-cols-2">
              <label className="min-w-0 text-xs font-bold text-slate-600">Period start
                <input type="date" value={periodStart} onChange={event => setPeriodStart(event.target.value)} className="mt-1 h-10 w-full min-w-0 rounded-xl border border-slate-200 px-2 text-sm text-slate-900" />
              </label>
              <label className="min-w-0 text-xs font-bold text-slate-600">Period end
                <input type="date" value={periodEnd} onChange={event => setPeriodEnd(event.target.value)} className="mt-1 h-10 w-full min-w-0 rounded-xl border border-slate-200 px-2 text-sm text-slate-900" />
              </label>
            </div>
            <Button onClick={() => void saveSpend()} disabled={saving || !spend} className="mt-4 h-10 rounded-xl">
              {saving && <Loader2 size={15} className="mr-2 animate-spin" />}
              Save spend
            </Button>
          </div>
        </div>
      )}

      {saveError && (
        <p role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{saveError}</p>
      )}

      {!data?.canManageSpend && data && (
        <p className="mt-5 rounded-xl bg-slate-50 p-3 text-xs leading-relaxed text-slate-600">
          You can view campaign results. A staff member with marketing-management access can create tracking links and record spend.
        </p>
      )}

      {data && (
        <div className="mt-6">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-black text-slate-900">Campaign detail</h3>
            <span className="text-xs text-slate-500">{data.windowStart} – {data.windowEnd} · {data.windowDays} days</span>
          </div>
          <p className="mb-3 text-xs leading-relaxed text-slate-500">
            Only campaigns with at least {data.minimumAudience} analytics-consented sessions are shown. Paid, delivered, or completed orders are credited to the most recent tagged campaign before checkout, when analytics consent was granted.
          </p>
          <div className="overflow-x-auto rounded-2xl border border-slate-100">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-black">Campaign</th>
                  <th className="px-4 py-3 font-black">Sessions</th>
                  <th className="px-4 py-3 font-black">Orders</th>
                  <th className="px-4 py-3 font-black">Attributed revenue</th>
                  <th className="px-4 py-3 font-black">Spend</th>
                  <th className="px-4 py-3 font-black">ROAS*</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.campaigns.map(row => (
                  <tr key={`${row.source}-${row.medium}-${row.campaign}`}>
                    <td className="max-w-64 px-4 py-3">
                      <span className="block break-words font-bold text-slate-900">{row.campaign}</span>
                      <span className="mt-1 block break-words text-xs text-slate-500">{row.source} · {row.medium}</span>
                    </td>
                    <td className="px-4 py-3 text-slate-700">{row.sessions.toLocaleString()}</td>
                    <td className="px-4 py-3 text-slate-700">{row.orders.toLocaleString()}</td>
                    <td className="px-4 py-3 font-bold text-slate-900">{formatPrice(row.revenue)}</td>
                    <td className="px-4 py-3 text-slate-700">{formatPrice(row.spend)}</td>
                    <td className="px-4 py-3 font-bold text-slate-900">{row.roas === null ? '—' : `${row.roas.toFixed(2)}×`}</td>
                  </tr>
                ))}
                {!data.campaigns.length && (
                  <tr><td colSpan={6} className="px-4 py-8 text-center text-sm text-slate-500">No campaigns meet the privacy threshold in this period yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-slate-500">
            *ROAS is attributed order revenue divided by recorded spend. It is not profit, causal lift, or a complete blended CAC measurement. No individual customer or email records are included.
          </p>
          {loading && <p className="mt-2 text-xs text-slate-400">Refreshing campaign data…</p>}
        </div>
      )}
    </Card>
  );
}
