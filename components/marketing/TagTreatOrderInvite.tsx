'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabaseClient';
import { useSettings } from '@/lib/useSettings';

type PilotClaim = {
  id: string;
  platform: 'instagram' | 'facebook' | 'whatsapp';
  status: 'pending' | 'approved' | 'rejected';
  rewardCode: string | null;
  expiresAt: string | null;
  redeemed: boolean;
  rejectionReason: string | null;
};

type PilotStatus = {
  arm: 'treatment' | 'control';
  firstOrder: boolean;
  campaign: {
    minimum_order_ksh: number;
    reward_percent: number;
    reward_cap_ksh: number;
    reward_valid_days: number;
  };
  claim: PilotClaim | null;
};

const platforms = [
  { id: 'instagram', label: 'Instagram' },
  { id: 'facebook', label: 'Facebook' },
  { id: 'whatsapp', label: 'WhatsApp Status' }
] as const;

const purchaseReasons = [
  { id: 'recommendation', label: 'A friend recommended Online Bar' },
  { id: 'price_or_offer', label: 'Price or an offer' },
  { id: 'selection', label: 'Product selection' },
  { id: 'delivery', label: 'Convenient delivery' },
  { id: 'other', label: 'Something else' }
] as const;

export default function TagTreatOrderInvite({ orderId, orderStatus }: { orderId: number; orderStatus: string }) {
  const { settings } = useSettings();
  const [pilot, setPilot] = useState<PilotStatus | null>(null);
  const [featureError, setFeatureError] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [platform, setPlatform] = useState<PilotClaim['platform']>('instagram');
  const [socialHandle, setSocialHandle] = useState('');
  const [purchaseReason, setPurchaseReason] = useState<(typeof purchaseReasons)[number]['id']>('other');
  const [proof, setProof] = useState<File | null>(null);
  const [repostPermission, setRepostPermission] = useState(false);
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [copied, setCopied] = useState(false);

  const loadPilotStatus = useCallback(async () => {
    const sessionId = localStorage.getItem('ob_session_id') || '';
    const session = supabase ? await supabase.auth.getSession() : null;
    const response = await fetch('/api/tag-treat/eligibility', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(session?.data.session?.access_token
          ? { Authorization: `Bearer ${session.data.session.access_token}` }
          : {})
      },
      body: JSON.stringify({ orderId, sessionId }),
      cache: 'no-store'
    });
    const result = await response.json() as PilotStatus & { error?: string; arm: PilotStatus['arm'] | null };
    if (!response.ok) {
      if (response.status === 503) setFeatureError('This offer is temporarily unavailable. Please check back later.');
      return;
    }
    if (result.arm === 'treatment') {
      setPilot(result as PilotStatus);
    } else {
      setPilot(null);
    }
    setFeatureError('');
  }, [orderId]);

  useEffect(() => {
    if (!['Paid', 'Delivered', 'Completed'].includes(orderStatus)) return;
    void loadPilotStatus().catch(error => {
      console.error('[TagTreatInvite] Could not load the pilot status:', error);
      setFeatureError('The Tag & Treat invitation could not be loaded. Please refresh this page.');
    });
  }, [loadPilotStatus, orderStatus]);

  useEffect(() => {
    if (pilot?.claim?.status !== 'pending') return;
    const interval = window.setInterval(() => {
      void loadPilotStatus().catch(error => {
        console.error('[TagTreatInvite] Could not refresh the pending claim:', error);
      });
    }, 30_000);
    return () => window.clearInterval(interval);
  }, [loadPilotStatus, pilot?.claim?.status]);

  async function submitProof(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!proof) {
      setSubmitError('Choose a screenshot to submit.');
      return;
    }
    setSubmitting(true);
    setSubmitError('');
    try {
      const session = supabase ? await supabase.auth.getSession() : null;
      const form = new FormData();
      form.set('orderId', String(orderId));
      form.set('sessionId', localStorage.getItem('ob_session_id') || '');
      form.set('platform', platform);
      form.set('socialHandle', socialHandle.trim());
      form.set('purchaseReason', purchaseReason);
      form.set('repostPermission', String(repostPermission));
      form.set('ageConfirmed', String(ageConfirmed));
      form.set('proof', proof);
      const response = await fetch('/api/tag-treat/claims', {
        method: 'POST',
        headers: session?.data.session?.access_token
          ? { Authorization: `Bearer ${session.data.session.access_token}` }
          : undefined,
        body: form
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) {
        throw new Error(response.status === 503
          ? 'Screenshot submission is temporarily unavailable. Please try again later.'
          : result.error || 'Your screenshot could not be submitted.');
      }
      setProof(null);
      await loadPilotStatus();
    } catch (error) {
      console.error('[TagTreatInvite] Could not submit proof:', error);
      setSubmitError(error instanceof Error ? error.message : 'Your screenshot could not be submitted.');
    } finally {
      setSubmitting(false);
    }
  }

  async function copyRewardCode() {
    if (!pilot?.claim?.rewardCode) return;
    try {
      await navigator.clipboard.writeText(pilot.claim.rewardCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch (error) {
      console.error('[TagTreatInvite] Could not copy the reward code:', error);
      setSubmitError('Copy was blocked. Select and copy the reward code manually.');
    }
  }

  if (!['Paid', 'Delivered', 'Completed'].includes(orderStatus)) return null;
  if (!pilot && !featureError) return null;
  if (pilot && !pilot.firstOrder && (!pilot.claim || pilot.claim.status === 'rejected')) return null;

  const accountUrl = platform === 'instagram'
    ? settings.social_links.instagram
    : platform === 'facebook'
      ? settings.social_links.facebook
      : settings.contact.whatsapp
        ? `https://wa.me/${settings.contact.whatsapp.replace(/\D/g, '')}`
        : '';
  const platformLabel = platforms.find(item => item.id === platform)?.label || 'social';
  const claim = pilot?.claim;

  return (
    <section className="mb-8 rounded-3xl border border-fuchsia-200 bg-gradient-to-br from-fuchsia-50 via-white to-amber-50 p-5 text-left shadow-sm sm:p-7">
      <p className="text-xs font-black uppercase tracking-[0.18em] text-fuchsia-800">Online Bar · Tag &amp; Treat pilot</p>
      {featureError && !pilot ? (
        <p role="status" className="mt-3 text-sm text-slate-700">{featureError}</p>
      ) : claim?.redeemed ? (
        <div className="mt-3">
          <h2 className="text-xl font-black text-slate-950">Your reward was used</h2>
          <p className="mt-1 text-sm text-slate-600">Thanks for sharing your Online Bar moment and helping us learn what works.</p>
        </div>
      ) : claim?.status === 'approved' && claim.rewardCode ? (
        <div className="mt-3">
          <h2 className="text-xl font-black text-slate-950">Your next-order reward is ready</h2>
          <p className="mt-1 text-sm text-slate-600">
            {pilot?.campaign.reward_percent}% off your next item subtotal of at least KES {pilot?.campaign.minimum_order_ksh.toLocaleString('en-KE')}, up to KES {pilot?.campaign.reward_cap_ksh}. Use within {pilot?.campaign.reward_valid_days} days.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <code className="rounded-xl border border-fuchsia-200 bg-white px-4 py-3 text-lg font-black tracking-widest text-fuchsia-900">{claim.rewardCode}</code>
            <button type="button" onClick={copyRewardCode} className="min-h-11 rounded-xl bg-fuchsia-700 px-4 py-2 text-sm font-bold text-white">
              {copied ? 'Copied' : 'Copy code'}
            </button>
            <Link href={`/checkout?coupon=${encodeURIComponent(claim.rewardCode)}`} className="inline-flex min-h-11 items-center rounded-xl border border-fuchsia-200 bg-white px-4 py-2 text-sm font-bold text-fuchsia-900 no-underline">
              Shop with reward
            </Link>
          </div>
          <p className="mt-2 text-xs text-slate-500">The code is tied to the phone number used for this order, is single-use, and cannot be combined with loyalty points or another item discount.</p>
        </div>
      ) : claim?.status === 'pending' ? (
        <div className="mt-3">
          <h2 className="text-xl font-black text-slate-950">Screenshot received — awaiting review</h2>
          <p className="mt-1 text-sm text-slate-600">We’ll review the tag manually. Your reward is issued only after approval.</p>
        </div>
      ) : claim?.status === 'approved' ? (
        <div className="mt-3">
          <h2 className="text-xl font-black text-slate-950">This reward has expired</h2>
          <p className="mt-1 text-sm text-slate-600">Thanks for taking part in the Tag &amp; Treat pilot.</p>
        </div>
      ) : (
        <>
          <h2 className="mt-2 text-xl font-black text-slate-950">Tag Online Bar. Get a reward on your next order.</h2>
          <p className="mt-2 text-sm leading-6 text-slate-700">
            Share an honest Online Bar moment on Instagram, Facebook, or WhatsApp Status and tag our official account. Submit a screenshot for manual review; no positive review is required. Approved posts earn {pilot?.campaign.reward_percent}% off your next item subtotal of at least KES {pilot?.campaign.minimum_order_ksh.toLocaleString('en-KE')}, capped at KES {pilot?.campaign.reward_cap_ksh}.
          </p>
          <form onSubmit={submitProof} className="mt-5 space-y-4">
            {claim?.status === 'rejected' && claim.rejectionReason && (
              <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                Your earlier screenshot was not approved: {claim.rejectionReason}. You can submit a corrected screenshot.
              </p>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-bold text-slate-700">
                Platform
                <select value={platform} onChange={event => setPlatform(event.target.value as PilotClaim['platform'])} className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm">
                  {platforms.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
                </select>
              </label>
              <label className="text-xs font-bold text-slate-700">
                Your social handle
                <input value={socialHandle} onChange={event => setSocialHandle(event.target.value)} maxLength={80} required placeholder="@yourhandle" className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm" />
              </label>
            </div>
            {accountUrl ? (
              <a href={accountUrl} target="_blank" rel="noreferrer" className="inline-flex text-sm font-bold text-fuchsia-800 underline">
                Open Online Bar on {platformLabel}
              </a>
            ) : (
              <p className="text-xs text-amber-800">The official {platformLabel} profile is not configured in store settings yet. Ask staff for the correct account before posting.</p>
            )}
            <label className="block text-xs font-bold text-slate-700">
              What influenced your order?
              <select value={purchaseReason} onChange={event => setPurchaseReason(event.target.value as (typeof purchaseReasons)[number]['id'])} className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm">
                {purchaseReasons.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
              </select>
            </label>
            <label className="block text-xs font-bold text-slate-700">
              Screenshot of your post or status
              <input type="file" accept="image/jpeg,image/png,image/webp" onChange={event => setProof(event.target.files?.[0] || null)} required className="mt-1 block min-h-11 w-full rounded-xl border border-slate-300 bg-white p-2 text-sm" />
              <span className="mt-1 block font-normal text-slate-500">JPEG, PNG, or WebP up to 5 MB. Screenshots are private and reviewed by staff.</span>
            </label>
            <label className="flex items-start gap-2 text-xs leading-5 text-slate-600">
              <input type="checkbox" checked={repostPermission} onChange={event => setRepostPermission(event.target.checked)} className="mt-1" />
              <span>Online Bar may repost my photo or screenshot. This is optional and does not affect reward approval.</span>
            </label>
            <label className="flex items-start gap-2 text-xs leading-5 text-slate-600">
              <input type="checkbox" checked={ageConfirmed} onChange={event => setAgeConfirmed(event.target.checked)} required className="mt-1" />
              <span>I confirm I am 18 or older. If my post includes this promotion, I will disclose that Online Bar offered a reward.</span>
            </label>
            {submitError && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{submitError}</p>}
            <button type="submit" disabled={submitting} className="min-h-12 w-full rounded-xl bg-fuchsia-700 px-5 py-3 text-sm font-black text-white disabled:cursor-not-allowed disabled:opacity-50">
              {submitting ? 'Submitting screenshot…' : 'Submit for review'}
            </button>
            <p className="text-[11px] leading-5 text-slate-500">
              Approval checks only that the official account was tagged; positive sentiment is not required. The reward is one-time, expires after 30 days, and cannot be combined with other item discounts or loyalty points.
            </p>
          </form>
        </>
      )}
    </section>
  );
}
