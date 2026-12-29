'use client';

import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Check, Clock3, ExternalLink, Gift, Loader2, RefreshCw, Users, X } from 'lucide-react';
import { useAdmin } from '@/context/AdminContext';
import { Button } from '@/components/ui/button';

type PilotClaim = {
  id: string;
  orderId: number;
  customerName: string;
  customerPhone: string | null;
  customerPhoneSuffix: string | null;
  platform: string;
  socialHandle: string;
  proofUrl: string;
  purchaseReason: string;
  repostPermission: boolean;
  status: 'pending' | 'approved' | 'rejected';
  rewardCode: string | null;
  rewardExpiresAt: string | null;
  redeemedOrderId: number | null;
  redeemedAt: string | null;
  rejectionReason: string | null;
  submittedAt: string;
  reviewedAt: string | null;
};

type ArmOutcome = {
  arm: 'treatment' | 'control';
  participants: number;
  repeatCustomers: number;
  repeatOrders: number;
  repeatRevenueKsh: number;
  repeatRate: number | null;
  matureParticipants: number;
  matureRepeatRate: number | null;
};

type PilotReport = {
  campaign: {
    title: string;
    is_active: boolean;
    starts_at: string;
    max_participants: number;
    reward_percent: number;
    reward_cap_ksh: number;
    minimum_order_ksh: number;
    reward_valid_days: number;
  };
  cohorts: { total: number; treatment: number; control: number; remaining: number };
  arms: ArmOutcome[];
  claims: { pending: number; approved: number; rejected: number; redeemed: number };
  platforms: Array<{ platform: string; submissions: number; approved: number; redeemed: number }>;
  canViewSensitive: boolean;
  claimsList: PilotClaim[];
  outcomesTruncated: boolean;
};

function formatKsh(amount: number) {
  return `KES ${amount.toLocaleString('en-KE')}`;
}

export default function TagTreatPilotDashboard() {
  useAdmin();
  const [report, setReport] = useState<PilotReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [reviewError, setReviewError] = useState('');
  const [reviewingId, setReviewingId] = useState('');
  const [rejectionReasons, setRejectionReasons] = useState<Record<string, string>>({});

  const loadReport = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const response = await fetch('/api/admin/tag-treat', { cache: 'no-store' });
      const result = await response.json() as PilotReport & { error?: string };
      if (!response.ok) throw new Error(result.error || 'Tag & Treat report could not be loaded.');
      setReport(result);
    } catch (error) {
      console.error('[TagTreatDashboard] Could not load the pilot report:', error);
      setLoadError(error instanceof Error ? error.message : 'Tag & Treat report could not be loaded.');
      setReport(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  async function reviewClaim(claimId: string, decision: 'approve' | 'reject') {
    const reason = rejectionReasons[claimId]?.trim() || '';
    if (decision === 'reject' && reason.length < 3) {
      setReviewError('Add a short reason before rejecting a screenshot.');
      return;
    }
    setReviewingId(claimId);
    setReviewError('');
    try {
      const response = await fetch('/api/admin/tag-treat', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ claimId, decision, reason })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'The claim decision could not be saved.');
      await loadReport();
    } catch (error) {
      console.error('[TagTreatDashboard] Could not save the review decision:', error);
      setReviewError(error instanceof Error ? error.message : 'The claim decision could not be saved.');
    } finally {
      setReviewingId('');
    }
  }

  function getWhatsAppLink(claim: PilotClaim) {
    if (!claim.customerPhone || !claim.rewardCode) return null;
    const rawPhone = claim.customerPhone.replace(/\D/g, '');
    const phone = rawPhone.startsWith('0') ? `254${rawPhone.slice(1)}` : rawPhone;
    const message = `Hi ${claim.customerName}, your Online Bar Tag & Treat proof is approved. Use reward code ${claim.rewardCode} on your next eligible order. It expires ${claim.rewardExpiresAt ? new Date(claim.rewardExpiresAt).toLocaleDateString() : 'in 30 days'}.`;
    return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
  }

  const treatment = report?.arms.find(arm => arm.arm === 'treatment');
  const control = report?.arms.find(arm => arm.arm === 'control');

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 sm:p-8">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-black uppercase tracking-[0.2em] text-fuchsia-700">Marketing research</p>
          <h1 className="mt-1 text-3xl font-black tracking-tight text-slate-950">Tag &amp; Treat pilot</h1>
          <p className="mt-2 max-w-2xl text-sm text-slate-600">Review customer proof privately, issue one-time rewards, and compare repeat orders with the holdout group.</p>
        </div>
        <Button type="button" variant="outline" onClick={() => void loadReport()} disabled={loading} className="min-h-11 rounded-xl">
          <RefreshCw className={`mr-2 h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </Button>
      </header>

      {loadError && (
        <div role="alert" className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
          <div><p className="font-bold">Pilot report unavailable</p><p className="mt-1">{loadError}</p></div>
        </div>
      )}
      {reviewError && (
        <div role="alert" className="flex items-start justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
          <span>{reviewError}</span>
          <button type="button" aria-label="Dismiss review error" onClick={() => setReviewError('')}><X className="h-4 w-4" /></button>
        </div>
      )}
      {loading && !report && <div className="flex items-center gap-2 py-12 text-sm text-slate-500"><Loader2 className="h-5 w-5 animate-spin" /> Loading pilot results…</div>}
      {report && (
        <>
          <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              { label: 'Enrolled customers', value: `${report.cohorts.total} / ${report.campaign.max_participants}`, icon: Users },
              { label: 'Proofs awaiting review', value: report.claims.pending, icon: Clock3 },
              { label: 'Approved proofs', value: report.claims.approved, icon: Check },
              { label: 'Rewards redeemed', value: report.claims.redeemed, icon: Gift }
            ].map(metric => (
              <article key={metric.label} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <metric.icon className="h-5 w-5 text-fuchsia-700" />
                <p className="mt-4 text-xs font-bold uppercase tracking-wide text-slate-500">{metric.label}</p>
                <p className="mt-1 text-2xl font-black text-slate-950">{metric.value}</p>
              </article>
            ))}
          </section>

          <section className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
            <div className="rounded-2xl border border-slate-200 bg-white p-5">
              <h2 className="text-lg font-black text-slate-950">Treatment vs. holdout</h2>
              <p className="mt-1 text-xs leading-5 text-slate-500">Repeat rate counts customers with at least one later Paid, Delivered, or Completed order. “Mature” includes customers enrolled at least 30 days ago.</p>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                {[treatment, control].map(arm => arm && (
                  <div key={arm.arm} className="rounded-xl bg-slate-50 p-4">
                    <p className="text-xs font-black uppercase tracking-wide text-slate-500">{arm.arm === 'treatment' ? 'Invited' : 'Holdout'}</p>
                    <p className="mt-2 text-2xl font-black text-slate-950">{arm.repeatRate === null ? '—' : `${arm.repeatRate}%`}</p>
                    <p className="text-xs text-slate-600">{arm.repeatCustomers} of {arm.participants} customers reordered</p>
                    <p className="mt-3 text-xs text-slate-600">Repeat orders: <b>{arm.repeatOrders}</b></p>
                    <p className="text-xs text-slate-600">Repeat revenue: <b>{formatKsh(arm.repeatRevenueKsh)}</b></p>
                    <p className="text-xs text-slate-600">30-day mature rate: <b>{arm.matureRepeatRate === null ? 'Not enough data' : `${arm.matureRepeatRate}% (${arm.matureParticipants})`}</b></p>
                  </div>
                ))}
              </div>
              {report.outcomesTruncated && <p className="mt-3 text-xs font-semibold text-amber-800">Outcome data reached the query limit; totals may be incomplete.</p>}
              <p className="mt-3 text-[11px] leading-5 text-slate-500">This is an early pilot, not a forecast or proof of causation. Compare both groups after the test matures; discounts, margin, fees, and delivery costs are not included in repeat revenue.</p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-5">
              <h2 className="text-lg font-black text-slate-950">Enrollment &amp; platforms</h2>
              <p className="mt-2 text-sm text-slate-600">Invited: {report.cohorts.treatment} · Holdout: {report.cohorts.control} · Remaining: {report.cohorts.remaining}</p>
              <div className="mt-4 space-y-3">
                {report.platforms.map(platform => (
                  <div key={platform.platform} className="flex items-center justify-between border-b border-slate-100 pb-3 text-sm last:border-0">
                    <span className="font-bold capitalize text-slate-700">{platform.platform}</span>
                    <span className="text-right text-xs text-slate-500">{platform.submissions} submitted · {platform.approved} approved · {platform.redeemed} redeemed</span>
                  </div>
                ))}
              </div>
              <div className="mt-4 rounded-xl bg-amber-50 p-3 text-xs leading-5 text-amber-900">
                Reward: {report.campaign.reward_percent}% off eligible items, up to {formatKsh(report.campaign.reward_cap_ksh)}; minimum item subtotal {formatKsh(report.campaign.minimum_order_ksh)}; expires after {report.campaign.reward_valid_days} days.
              </div>
            </div>
          </section>

          <section className="space-y-4">
            <div>
              <h2 className="text-xl font-black text-slate-950">Screenshot review queue</h2>
              <p className="mt-1 text-sm text-slate-600">Approve only when the official Online Bar account is tagged. Do not require a positive sentiment or review.</p>
            </div>
            {report.claimsList.length === 0 && <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">No proof screenshots have been submitted yet.</p>}
            <div className="grid gap-4 xl:grid-cols-2">
              {report.claimsList.map(claim => (
                <article key={claim.id} className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                  <div className="grid sm:grid-cols-[180px_1fr]">
                    <a href={claim.proofUrl} target="_blank" rel="noreferrer" className="group relative block min-h-48 bg-slate-100">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={claim.proofUrl} alt={`Private ${claim.platform} screenshot from ${claim.socialHandle}`} className="h-full min-h-48 w-full object-cover" />
                      <span className="absolute bottom-2 right-2 rounded-lg bg-black/70 p-2 text-white"><ExternalLink className="h-4 w-4" /></span>
                    </a>
                    <div className="space-y-3 p-4">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="font-black text-slate-950">{claim.customerName} · Order #{claim.orderId}</p>
                          <p className="mt-1 text-xs text-slate-500">{claim.platform} · {claim.socialHandle} · phone ending {claim.customerPhoneSuffix || 'unknown'}</p>
                        </div>
                        <span className={`rounded-full px-3 py-1 text-[10px] font-black uppercase ${claim.status === 'pending' ? 'bg-amber-100 text-amber-800' : claim.status === 'approved' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>{claim.status}</span>
                      </div>
                      <p className="text-xs text-slate-600">Order reason: <b>{claim.purchaseReason.replaceAll('_', ' ')}</b> · Repost permission: <b>{claim.repostPermission ? 'yes' : 'no'}</b></p>
                      <p className="text-[11px] text-slate-500">Submitted {new Date(claim.submittedAt).toLocaleString()}</p>
                      {claim.status === 'pending' && (
                        <div className="space-y-2 border-t border-slate-100 pt-3">
                          <label className="block text-xs font-bold text-slate-600">
                            Rejection reason (only needed to reject)
                            <input value={rejectionReasons[claim.id] || ''} onChange={event => setRejectionReasons(prev => ({ ...prev, [claim.id]: event.target.value }))} maxLength={300} className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-3 text-sm" placeholder="For example: account tag is not visible" />
                          </label>
                          <div className="flex gap-2">
                            <Button type="button" onClick={() => void reviewClaim(claim.id, 'approve')} disabled={Boolean(reviewingId)} className="min-h-10 flex-1 rounded-lg bg-emerald-700 text-xs font-bold text-white hover:bg-emerald-800">
                              {reviewingId === claim.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="mr-1 h-4 w-4" />} Approve &amp; issue reward
                            </Button>
                            <Button type="button" variant="outline" onClick={() => void reviewClaim(claim.id, 'reject')} disabled={Boolean(reviewingId)} className="min-h-10 rounded-lg border-rose-200 px-3 text-xs font-bold text-rose-800">
                              <X className="mr-1 h-4 w-4" /> Reject
                            </Button>
                          </div>
                        </div>
                      )}
                      {claim.status === 'approved' && claim.rewardCode && (
                        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                          <p className="text-xs font-bold text-emerald-900">Reward: <code className="font-black">{claim.rewardCode}</code></p>
                          <p className="mt-1 text-[11px] text-emerald-800">Expires {claim.rewardExpiresAt ? new Date(claim.rewardExpiresAt).toLocaleDateString() : 'in 30 days'}{claim.redeemedOrderId ? ` · Redeemed on order #${claim.redeemedOrderId}` : ''}</p>
                          {!claim.redeemedOrderId && getWhatsAppLink(claim) && (
                            <a href={getWhatsAppLink(claim)!} target="_blank" rel="noreferrer" className="mt-2 inline-flex min-h-9 items-center rounded-lg bg-emerald-700 px-3 text-xs font-bold text-white no-underline">Open WhatsApp handoff</a>
                          )}
                          {!claim.customerPhone && report.canViewSensitive && <p className="mt-2 text-[11px] text-amber-800">Full phone number is not available on the linked order. Give the customer the code when they contact support.</p>}
                        </div>
                      )}
                      {claim.status === 'rejected' && claim.rejectionReason && <p className="rounded-lg bg-rose-50 p-2 text-xs text-rose-800">Reason: {claim.rejectionReason}</p>}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </section>
          <p className="text-xs leading-5 text-slate-500">
            Private screenshots are available to staff with marketing access and expire from this view after 10 minutes; refresh to get a new secure link. {report.canViewSensitive ? 'Your role can view customer phone numbers for reward handoff.' : 'Customer phone numbers are masked for your role.'}
          </p>
        </>
      )}
    </div>
  );
}
