'use client';

import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { Share2 } from 'lucide-react';
import { getLocalConsent } from '@/lib/consentService';
import { isBuiltInAnalyticsEnabled, PROVIDER_UPDATED_EVENT } from '@/lib/analyticsProvider';
import {
  beginSplitPaymentJourney,
  clearSplitPaymentJourney,
  trackSplitPaymentJourneyEvent
} from '@/lib/splitPaymentAnalytics.client';
import { trackCheckoutScreenEvent } from '@/lib/checkoutScreenTracking';
import type { CheckoutScreenAssignment } from '@/lib/checkoutScreenExperiment';

type Contributor = {
  name: string;
  amountKsh: number;
  status: string;
  createdAt: string;
  receipt: string | null;
};
type SplitSummary = {
  analyticsSessionId: string;
  orderId: number;
  provider: 'PayHero' | 'Daraja' | string;
  orderStatus: string;
  totalKsh: number;
  paidKsh: number;
  reservedKsh: number;
  remainingKsh: number;
  expiresAt: string;
  sessionStatus: string;
  contributors: Contributor[];
  error?: string;
};

const money = (amount: number) => new Intl.NumberFormat('en-KE', {
  style: 'currency',
  currency: 'KES',
  maximumFractionDigits: 0
}).format(amount);

function uuidV4() {
  return crypto.randomUUID();
}

export default function SplitPaymentPage() {
  const { token } = useParams<{ token: string }>();
  const [summary, setSummary] = useState<SplitSummary | null>(null);
  const [payerName, setPayerName] = useState('');
  const [phone, setPhone] = useState('');
  const [amount, setAmount] = useState('');
  const [equalSplitCount, setEqualSplitCount] = useState('2');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [analyticsEnabled, setAnalyticsEnabled] = useState(false);
  const [recipientLabel, setRecipientLabel] = useState('');
  const [inviteId, setInviteId] = useState<string | null>(null);
  const [screenAssignment, setScreenAssignment] = useState<CheckoutScreenAssignment | null>(null);
  const conversionRequests = useRef(new Set<string>());

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const invite = params.get('invite');
    if (invite && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(invite)) {
      setInviteId(invite);
    }
    const experimentId = params.get('screenExperiment');
    const variant = params.get('screenVariant');
    if (experimentId && /^[0-9a-f-]{36}$/i.test(experimentId) && (variant === 'A' || variant === 'B')) {
      setScreenAssignment({ experimentId, variant, inExperiment: true });
    }
  }, []);

  useEffect(() => {
    const syncConsent = () => setAnalyticsEnabled(
      getLocalConsent().analytics && isBuiltInAnalyticsEnabled()
    );
    syncConsent();
    window.addEventListener('ob-consent-updated', syncConsent);
    window.addEventListener(PROVIDER_UPDATED_EVENT, syncConsent);
    return () => {
      window.removeEventListener('ob-consent-updated', syncConsent);
      window.removeEventListener(PROVIDER_UPDATED_EVENT, syncConsent);
    };
  }, []);

  const load = useCallback(async () => {
    if (!token) return;
    const response = await fetch(`/api/split-pay/${encodeURIComponent(token)}`, { cache: 'no-store' });
    const result = await response.json() as SplitSummary;
    if (!response.ok) throw new Error(result.error || 'Could not load this payment link.');
    setSummary(result);
    setAmount(current => !current || Number(current) > result.remainingKsh
      ? String(result.remainingKsh)
      : current);
    if (result.sessionStatus === 'paid') setNotice('The full bill is paid. The order can now be prepared.');
    if (result.sessionStatus === 'refund_required') setNotice('This payment window expired after partial payment. New payments are stopped; contact support to arrange a refund to each payer.');
    if (result.sessionStatus === 'expired') setNotice('This payment window expired before the bill was paid. No additional payments can be made.');
  }, [token]);

  useEffect(() => {
    let active = true;
    void load().catch(cause => {
      if (active) setError(cause instanceof Error ? cause.message : 'Could not load this payment link.');
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [load]);

  useEffect(() => {
    if (!analyticsEnabled) {
      clearSplitPaymentJourney();
      return;
    }
    if (summary?.analyticsSessionId) {
      void beginSplitPaymentJourney(summary.analyticsSessionId, inviteId);
    }
  }, [analyticsEnabled, inviteId, summary?.analyticsSessionId]);

  useEffect(() => {
    if (!token || !summary || !['active', 'refund_required'].includes(summary.sessionStatus)) return;
    const interval = setInterval(() => {
      void load().catch(cause => {
        console.error('Split payment refresh failed:', cause);
      });
    }, 5000);
    return () => clearInterval(interval);
  }, [load, summary, token]);

  useEffect(() => {
    if (
      !screenAssignment
      || !summary
      || summary.sessionStatus !== 'paid'
      || !['Paid', 'Delivered', 'Completed'].includes(summary.orderStatus)
      || !getLocalConsent().analytics
    ) return;
    const conversionKey = `ob_checkout_screen_conversion:${screenAssignment.experimentId}:${summary.orderId}`;
    if (conversionRequests.current.has(conversionKey)) return;
    let recorded = false;
    try {
      recorded = localStorage.getItem(conversionKey) === 'recorded';
    } catch (cause) {
      console.warn('Split-payment conversion deduplication could not be read:', cause);
    }
    if (recorded) return;
    conversionRequests.current.add(conversionKey);
    void trackCheckoutScreenEvent('CHECKOUT_SCREEN_CONVERSION', screenAssignment, { orderId: summary.orderId })
      .then(saved => {
        conversionRequests.current.delete(conversionKey);
        if (!saved) return;
        try {
          localStorage.setItem(conversionKey, 'recorded');
        } catch (cause) {
          console.warn('Split-payment conversion deduplication could not be saved:', cause);
        }
      });
  }, [screenAssignment, summary]);

  const startingContributions = summary?.contributors
    .filter(contributor => contributor.status === 'initializing') || [];
  const pendingContributions = summary?.contributors
    .filter(contributor => contributor.status === 'pending') || [];
  const unconfirmedContributions = summary?.contributors
    .filter(contributor => contributor.status === 'unknown') || [];
  const sumContributionAmounts = (contributors: Contributor[]) =>
    contributors.reduce((sum, contributor) => sum + contributor.amountKsh, 0);
  const startingKsh = sumContributionAmounts(startingContributions);
  const pendingPromptKsh = sumContributionAmounts(pendingContributions);
  const unconfirmedKsh = sumContributionAmounts(unconfirmedContributions);

  async function submitPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !summary) return;
    setSaving(true);
    setError('');
    setNotice('');
    void trackSplitPaymentJourneyEvent('SPLIT_PAYMENT_ATTEMPTED', {
      amountKsh: Number(amount)
    });
    try {
      const response = await fetch(`/api/split-pay/${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': uuidV4()
        },
        body: JSON.stringify({
          payerName,
          phone,
          amountKsh: Number(amount)
        })
      });
      const result = await response.json() as {
        message?: string;
        error?: string;
        paymentStatus?: string;
      };
      if (!response.ok && response.status !== 202) {
        void trackSplitPaymentJourneyEvent('SPLIT_PAYMENT_ATTEMPT_FAILED', {
          httpStatus: response.status
        });
        throw new Error(result.error || 'Could not start this payment.');
      }
      setNotice(result.paymentStatus === 'unknown'
        ? ''
        : result.message || `Check your phone for the ${summary.provider === 'PayHero' ? 'PayHero' : 'Safaricom'} M-Pesa prompt.`);
      if (response.ok || response.status === 202) {
        setPayerName('');
        setPhone('');
        await load();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not start this payment.');
    } finally {
      setSaving(false);
    }
  }

  function chooseEqualShare() {
    if (!summary) return;
    const count = Number(equalSplitCount);
    if (!Number.isSafeInteger(count) || count < 2 || count > 20) {
      setError('Choose between 2 and 20 people for an equal split.');
      return;
    }
    if (summary.remainingKsh % count !== 0) {
      setError(`KES ${summary.remainingKsh} does not split into equal whole-shilling amounts between ${count} people. Use custom amounts.`);
      return;
    }
    setError('');
    setAmount(String(summary.remainingKsh / count));
  }

  async function shareLink() {
    const label = recipientLabel.trim();
    if (label.length > 40 || /[^\s@]+@[^\s@]+\.[^\s@]{2,}/i.test(label) || /(?:\+?254|0)(?:[\s()-]*\d){9}/.test(label)) {
      setError('Use a first name or nickname only. Do not enter an email address or phone number.');
      return;
    }
    try {
      const newInviteId = uuidV4();
      const link = new URL(window.location.href);
      link.searchParams.set('invite', newInviteId);
      await navigator.clipboard.writeText(link.toString());
      setNotice('Payment link copied. Share it with the person contributing to the bill.');
      void trackSplitPaymentJourneyEvent('SPLIT_PAYMENT_LINK_SHARED', {
        split_payment_invite_id: newInviteId
      });
      void trackSplitPaymentJourneyEvent('SPLIT_PAYMENT_INVITE_CREATED', {
        split_payment_invite_id: newInviteId,
        ...(label ? { recipient_label: label } : {})
      });
      setRecipientLabel('');
      setError('');
    } catch {
      setError('The browser blocked copying. Select and copy the payment link from the address bar.');
    }
  }

  const canPay = summary?.sessionStatus === 'active' && summary.remainingKsh > 0;
  const statusLabel = (value: string) => value.replaceAll('_', ' ');
  const paidProgress = summary ? Math.min(100, summary.paidKsh / summary.totalKsh * 100) : 0;
  const reservedProgress = summary ? Math.min(
    100 - paidProgress,
    summary.reservedKsh / summary.totalKsh * 100
  ) : 0;
  const confirmedPercent = Math.floor(paidProgress);
  const contributorStatus = (value: string) => {
    if (value === 'paid') return 'Payment confirmed';
    if (value === 'pending') return 'Waiting for M-Pesa confirmation';
    if (value === 'initializing') return 'Starting payment prompt';
    if (value === 'unknown') return 'Prompt status unconfirmed — do not retry';
    if (value === 'failed') return 'Payment failed';
    if (value === 'review') return 'Needs payment review';
    return statusLabel(value);
  };

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 text-slate-950 sm:px-8">
      <div className="mx-auto max-w-2xl space-y-6">
        <header className="text-center">
          <p className="text-xs font-black uppercase tracking-[0.2em] text-emerald-700">Online Bar · split bill</p>
          <h1 className="mt-2 text-3xl font-black">One order, shared payments</h1>
          <p className="mt-2 text-sm text-slate-600">Each person enters their own name, phone, and share to receive a separate {summary?.provider === 'PayHero' ? 'PayHero' : 'Safaricom'} M-Pesa prompt. The order is released only after every share is verified.</p>
        </header>
        {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}</p>}
        {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">{notice}</p>}
        {loading ? <section className="rounded-2xl bg-white p-6 text-center text-slate-600">Loading shared bill…</section>
          : summary ? (
            <>
              <section className="space-y-5 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
                <div className="flex items-start justify-between gap-3">
                  <div><p className="text-xs font-bold uppercase tracking-wider text-slate-500">Order #{summary.orderId}</p><p className="mt-1 text-sm text-slate-600">One bill shared by everyone</p></div>
                  <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
                    <input
                      value={recipientLabel}
                      onChange={event => setRecipientLabel(event.target.value)}
                      maxLength={40}
                      aria-label="Recipient nickname for tracking"
                      placeholder="Recipient nickname (optional)"
                      className="min-w-0 rounded-xl border border-slate-300 px-3 py-2 text-sm"
                    />
                    <button onClick={() => void shareLink()} className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold"><Share2 size={16} /> Copy unique link</button>
                  </div>
                </div>
                <p className="text-xs text-slate-500">Each copy gets its own invite link. Use a first name or nickname only—never a phone number or email. Visit tracking is recorded only when the recipient consents to analytics.</p>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="rounded-2xl bg-slate-50 p-4"><p className="text-xs font-bold uppercase text-slate-500">Order total</p><p className="mt-1 text-xl font-black">{money(summary.totalKsh)}</p></div>
                  <div className="rounded-2xl bg-emerald-50 p-4"><p className="text-xs font-bold uppercase text-emerald-800">Verified paid</p><p className="mt-1 text-xl font-black text-emerald-950">{money(summary.paidKsh)}</p></div>
                  <div className="rounded-2xl bg-amber-50 p-4"><p className="text-xs font-bold uppercase text-amber-800">Still to pay</p><p className="mt-1 text-xl font-black text-amber-950">{money(summary.remainingKsh)}</p></div>
                </div>
                <div>
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-black text-slate-800">Group payment progress</span>
                    <span className="font-bold text-emerald-800">{confirmedPercent}% verified</span>
                  </div>
                  <div
                    role="progressbar"
                    aria-label="Verified group payment progress"
                    aria-valuemin={0}
                    aria-valuemax={summary.totalKsh}
                    aria-valuenow={summary.paidKsh}
                    aria-valuetext={`${money(summary.paidKsh)} verified; ${money(pendingPromptKsh)} prompt pending; ${money(unconfirmedKsh)} status unconfirmed; ${money(summary.remainingKsh)} still to pay`}
                    className="flex h-3 w-full overflow-hidden rounded-full bg-slate-200"
                  >
                    <div className="h-full bg-emerald-600 transition-all duration-500" style={{ width: `${paidProgress}%` }} />
                    <div className="h-full bg-blue-500 transition-all duration-500" style={{ width: `${reservedProgress}%` }} />
                  </div>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-600">
                    <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-emerald-600" /> Verified {money(summary.paidKsh)}</span>
                    {startingKsh > 0 && <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-sky-400" /> Request processing {money(startingKsh)}</span>}
                    {pendingPromptKsh > 0 && <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-blue-500" /> Prompt pending {money(pendingPromptKsh)}</span>}
                    {unconfirmedKsh > 0 && <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-amber-500" /> Status unconfirmed {money(unconfirmedKsh)}</span>}
                    <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-slate-300" /> Balance {money(summary.remainingKsh)}</span>
                  </div>
                </div>
                {pendingPromptKsh > 0 && <p className="rounded-xl bg-blue-50 p-3 text-sm text-blue-900">{money(pendingPromptKsh)} has a confirmed M-Pesa prompt in progress and is reserved against the balance. Do not send another payment while it is pending.</p>}
                {unconfirmedKsh > 0 && <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">We could not confirm whether the {summary.provider === 'PayHero' ? 'PayHero' : 'M-Pesa'} prompt was sent for {money(unconfirmedKsh)}. Check the payer&apos;s phone and do not submit this contribution again until its status is confirmed or support clears it.</p>}
                <div className="flex flex-wrap justify-between gap-2 text-xs text-slate-500">
                  <span>{startingContributions.length} processing · {pendingContributions.length} prompt pending · {unconfirmedContributions.length} unconfirmed</span>
                  <span>{summary.provider === 'PayHero' ? 'PayHero M-Pesa' : 'Safaricom M-Pesa'}</span>
                  <span>Payment window ends {new Date(summary.expiresAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
                </div>
              </section>

              {canPay && (
                <form onSubmit={submitPayment} className="grid gap-4 rounded-3xl border border-slate-200 bg-white p-6 sm:p-8">
                  <div><h2 className="text-xl font-black">Pay your part</h2><p className="mt-1 text-sm text-slate-600">Use your own name and phone number so the contribution can be matched to the M-Pesa receipt.</p></div>
                  <label className="grid gap-1 text-sm font-bold">Your name
                    <input required minLength={2} maxLength={100} autoComplete="name" value={payerName}
                      onChange={event => setPayerName(event.target.value)} className="h-12 rounded-xl border border-slate-300 px-3" />
                  </label>
                  <label className="grid gap-1 text-sm font-bold">M-Pesa phone number
                    <input required type="tel" autoComplete="tel" maxLength={20} placeholder="07XX XXX XXX" value={phone}
                      onChange={event => setPhone(event.target.value)} className="h-12 rounded-xl border border-slate-300 px-3" />
                  </label>
                  <label className="grid gap-1 text-sm font-bold">Amount (whole KSh)
                    <input required type="number" min="1" max={summary.remainingKsh} step="1" value={amount}
                      onChange={event => setAmount(event.target.value)} className="h-12 rounded-xl border border-slate-300 px-3" />
                  </label>
                  <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto]">
                    <input aria-label="Number of people in equal split" type="number" min="2" max="20" step="1" value={equalSplitCount}
                      onChange={event => setEqualSplitCount(event.target.value)} className="h-11 rounded-xl border border-slate-300 px-3" />
                    <button type="button" onClick={chooseEqualShare} className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-bold">Set equal share</button>
                    <button type="button" onClick={() => setAmount(String(summary.remainingKsh))} className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-bold">Pay remaining</button>
                  </div>
                  <button disabled={saving || !canPay} className="rounded-xl bg-emerald-700 px-5 py-4 font-black text-white disabled:opacity-50">
                    {saving ? 'Starting M-Pesa prompt…' : `Pay ${amount ? money(Number(amount)) : 'your part'}`}
                  </button>
                  <p className="text-xs leading-5 text-slate-500">Every contribution is checked against the M-Pesa callback and server verification. Pending prompts reserve their amount to prevent overpayment.</p>
                </form>
              )}

              <section className="space-y-3 rounded-3xl border border-slate-200 bg-white p-6">
                <div className="flex items-center justify-between gap-3"><h2 className="text-lg font-black">Contributions</h2><span className="text-xs text-slate-500">Updates automatically</span></div>
                {summary.contributors.length === 0 ? <p className="text-sm text-slate-500">No payments started yet. Share the link with everyone who is contributing.</p>
                  : summary.contributors.map((contributor, index) => (
                    <div key={`${contributor.name}-${contributor.createdAt}-${index}`} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 p-3">
                      <div><p className="font-bold">{contributor.name}</p><p className="text-xs text-slate-500">{new Date(contributor.createdAt).toLocaleString()}{contributor.receipt ? ` · M-Pesa ${contributor.receipt}` : ''}</p></div>
                      <div className="text-right"><p className="font-black">{money(contributor.amountKsh)}</p><p className={`text-xs font-bold ${contributor.status === 'paid' ? 'text-emerald-700' : ['pending', 'initializing', 'unknown'].includes(contributor.status) ? 'text-blue-700' : contributor.status === 'failed' ? 'text-rose-700' : 'text-slate-500'}`}>{contributorStatus(contributor.status)}</p></div>
                    </div>
                  ))}
              </section>
              <p className="text-center text-xs leading-5 text-slate-500">If the payment window expires after a contribution was completed, further payments stop and support must arrange any refund. Refunds are not yet automated.</p>
            </>
          ) : null}
      </div>
    </main>
  );
}
