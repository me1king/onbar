'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  Building2,
  CalendarDays,
  CheckCircle2,
  CircleDollarSign,
  CreditCard,
  Landmark,
  Loader2,
  Smartphone,
  Store,
  X
} from 'lucide-react';
import { merchantSupabase } from '@/lib/merchantSupabaseClient';
import { supabase } from '@/lib/supabaseClient';
import {
  calculateMerchantMonthlyPrice,
  DEFAULT_MERCHANT_BILLING_COPY,
  getExpectedMerchantPilotReviews,
  isMerchantBankTransferReady,
  merchantBillingPlans,
  MERCHANT_REVIEW_INTERVAL_DAYS,
  MERCHANT_TRIAL_DAYS,
  normalizeMerchantBillingCopy,
  type MerchantBillingCopy,
  type MerchantBillingPlanId
} from '@/lib/merchantBilling';

interface MerchantLocation {
  id: string;
  business_name: string;
  trading_name: string | null;
  business_type: string;
  status: string;
}

interface MerchantPlanAccess {
  planId: MerchantBillingPlanId;
  planName: string;
  accessActive: boolean;
  accessSource: 'starter' | 'trial' | 'paid';
  features: Record<string, boolean>;
}

interface MerchantEnrollment {
  id: string;
  application_id: string;
  plan: MerchantBillingPlanId;
  monthly_fee_kes: number;
  onboarding_fee_kes: number;
  monthly_discount_percent: number;
  trial_days: number;
  status: 'offered' | 'approved' | 'rejected' | 'active' | 'completed' | 'cancelled';
  merchant_accepted_at: string | null;
  activated_at: string | null;
  reviewed_at: string | null;
  created_at: string;
  created_by: string;
}

interface MerchantInvoice {
  id: string;
  enrollment_id: string;
  invoice_number: string;
  invoice_type: 'onboarding_fee' | 'subscription';
  amount_kes: number;
  due_date: string;
  period_start: string | null;
  period_end: string | null;
  status: 'pending' | 'paid' | 'waived' | 'void';
  payment_reference: string | null;
  payment_method: string | null;
  paid_at: string | null;
  note: string | null;
}

interface MerchantPaymentAttempt {
  id: number;
  invoice_id: string;
  status: 'initializing' | 'queued' | 'unknown' | 'paid' | 'failed' | 'review';
  created_at: string;
  updated_at: string;
}

interface MerchantWeeklyReview {
  id: string;
  enrollment_id: string;
  review_week: number;
  overall_rating: number;
  worked_well: string;
  needs_fixing: string;
  would_add: string;
  would_remove: string;
  submitted_by: string;
  submitted_at: string;
}

interface BillingData {
  locations: MerchantLocation[];
  enrollments: MerchantEnrollment[];
  invoices: MerchantInvoice[];
  reviews: MerchantWeeklyReview[];
  paymentAttempts: MerchantPaymentAttempt[];
  planAccessByLocation: Record<string, MerchantPlanAccess>;
  merchantPlanCopy: MerchantBillingCopy;
}

type CheckoutInvoice = Pick<MerchantInvoice,
  'id' | 'enrollment_id' | 'invoice_number' | 'invoice_type' | 'amount_kes' | 'due_date'
  | 'period_start' | 'period_end' | 'status' | 'payment_reference' | 'payment_method' | 'note'>;

interface CheckoutSession {
  planId: MerchantBillingPlanId | null;
  invoice: CheckoutInvoice | null;
  method: 'mpesa' | 'bank' | null;
  mode: 'choose' | 'sending' | 'waiting' | 'paid' | 'failed' | 'review' | 'bank_details' | 'bank_submitted';
  error: string;
}

const emptyData: BillingData = {
  locations: [],
  enrollments: [],
  invoices: [],
  reviews: [],
  paymentAttempts: [],
  planAccessByLocation: {},
  merchantPlanCopy: DEFAULT_MERCHANT_BILLING_COPY
};
const currency = new Intl.NumberFormat('en-KE', { maximumFractionDigits: 0 });
const merchantFeatures: Record<string, { label: string; href: string }> = {
  staffManagement: { label: 'Staff roles and access controls', href: '/merchant/team' },
  supplierProcurement: { label: 'Supplier procurement', href: '/merchant/procurement' },
  customerInsights: { label: 'Customer behavior insights', href: '/merchant/events' },
  profitAnalytics: { label: 'Cost-aware gross profit reporting', href: '/merchant/insights' },
  customerMarketing: { label: 'Customer groups and in-app offers', href: '/merchant/events' },
  expenseLedger: { label: 'Expense ledger', href: '/merchant/expenses' },
  operationsToolkit: { label: 'Staff shifts and returnable stock', href: '/merchant/operations' },
  cashFlowForecast: { label: '30-day cash-flow forecast', href: '/merchant/finance' },
  staffTaskLists: { label: 'Shift checklists and task completion', href: '/merchant/operations' },
  riderTracking: { label: 'Active-delivery rider location', href: '/merchant/network?section=orders' },
  multiLocation: { label: 'Multi-location management', href: '/merchant/business' }
};

function money(amount: number) {
  return `KES ${currency.format(amount)}`;
}

function dateOnly(date: Date) {
  return date.toISOString().slice(0, 10);
}

function addDays(date: string, days: number) {
  const result = new Date(`${date}T00:00:00.000Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return dateOnly(result);
}

function formatDate(date: string) {
  return new Date(`${date}T00:00:00.000Z`).toLocaleDateString('en-KE', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Africa/Nairobi'
  });
}

function enrollmentLabel(status: MerchantEnrollment['status']) {
  const labels: Record<MerchantEnrollment['status'], string> = {
    offered: 'Offer sent · awaiting your decision',
    approved: 'Accepted · waiting for trial activation',
    active: 'Pilot active',
    rejected: 'Offer declined',
    completed: 'Pilot completed',
    cancelled: 'Pilot cancelled'
  };
  return labels[status];
}

function invoiceLabel(invoice: MerchantInvoice) {
  if (invoice.status === 'pending' && invoice.due_date < dateOnly(new Date())) return 'Overdue';
  return invoice.status.charAt(0).toUpperCase() + invoice.status.slice(1);
}

function WeeklyReviewForm({
  enrollmentId,
  weekNumber,
  accessToken,
  onSubmitted
}: {
  enrollmentId: string;
  weekNumber: number;
  accessToken: string;
  onSubmitted: (review: MerchantWeeklyReview) => void;
}) {
  const [rating, setRating] = useState('5');
  const [workedWell, setWorkedWell] = useState('');
  const [needsFixing, setNeedsFixing] = useState('');
  const [wouldAdd, setWouldAdd] = useState('');
  const [wouldRemove, setWouldRemove] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');

  async function submitReview(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setWorking(true);
    setError('');
    try {
      const response = await fetch('/api/merchant/billing', {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'submit_weekly_review',
          enrollmentId,
          weekNumber,
          overallRating: Number(rating),
          workedWell,
          needsFixing,
          wouldAdd,
          wouldRemove
        })
      });
      const result = await response.json() as { error?: string; review?: MerchantWeeklyReview };
      if (!response.ok) throw new Error(result.error || 'Your weekly review could not be submitted.');
      if (!result.review) throw new Error('Your review was saved, but its confirmation could not be loaded. Refresh your billing page.');
      onSubmitted(result.review);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Your weekly review could not be submitted.');
    } finally {
      setWorking(false);
    }
  }

  const prompts = [
    { label: 'What worked well?', placeholder: 'Tell us about a good part of your experience.', value: workedWell, change: setWorkedWell },
    { label: 'What needs fixing or changing?', placeholder: 'If nothing needs fixing, write “Nothing to fix”.', value: needsFixing, change: setNeedsFixing },
    { label: 'What would you like added?', placeholder: 'If you have no additions, write “Nothing to add”.', value: wouldAdd, change: setWouldAdd },
    { label: 'What should be removed?', placeholder: 'If nothing should be removed, write “Nothing to remove”.', value: wouldRemove, change: setWouldRemove }
  ];

  return (
    <form onSubmit={submitReview} className="rounded-2xl border border-sky-200 bg-white p-4">
      <h4 className="font-black">Week {weekNumber} feedback</h4>
      <label className="mt-3 block text-xs font-bold text-slate-600">
        Overall experience
        <select value={rating} onChange={event => setRating(event.target.value)} className="mt-1 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900">
          <option value="5">5 · Excellent</option>
          <option value="4">4 · Good</option>
          <option value="3">3 · Okay</option>
          <option value="2">2 · Poor</option>
          <option value="1">1 · Very poor</option>
        </select>
      </label>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        {prompts.map(prompt => (
          <label key={prompt.label} className="text-xs font-bold text-slate-600">
            {prompt.label}
            <textarea required minLength={3} maxLength={2000} value={prompt.value} onChange={event => prompt.change(event.target.value)} placeholder={prompt.placeholder} className="mt-1 min-h-24 w-full rounded-lg border border-slate-200 bg-white p-3 text-sm font-normal text-slate-900" />
          </label>
        ))}
      </div>
      {error && <p role="alert" className="mt-3 text-sm font-semibold text-rose-700">{error}</p>}
      <button type="submit" disabled={working} className="mt-3 inline-flex min-h-10 items-center rounded-xl bg-sky-800 px-4 text-xs font-black uppercase tracking-wide text-white disabled:opacity-50">
        {working && <Loader2 size={14} className="mr-2 animate-spin" />}
        Submit week {weekNumber} review
      </button>
    </form>
  );
}

export default function MerchantBillingPage() {
  const [data, setData] = useState<BillingData>(emptyData);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [signedIn, setSignedIn] = useState(false);
  const [accessToken, setAccessToken] = useState('');
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [paymentPhone, setPaymentPhone] = useState('');
  const [selectedLocationId, setSelectedLocationId] = useState('');
  const [checkout, setCheckout] = useState<CheckoutSession | null>(null);
  const [bankTransferReference, setBankTransferReference] = useState('');

  useEffect(() => {
    let active = true;
    async function loadBilling() {
      try {
        const clients = [supabase, merchantSupabase].filter((client): client is NonNullable<typeof client> => client !== null);
        if (clients.length === 0) throw new Error('Merchant sign-in is not configured on this site.');
        const sessions = await Promise.all(clients.map(client => client.auth.getSession()));
        const tokens = [...new Set(sessions.map(result => result.data.session?.access_token).filter((value): value is string => Boolean(value)))];
        if (tokens.length === 0) {
          const sessionError = sessions.find(result => result.error)?.error;
          if (sessionError) throw sessionError;
          if (active) setError('Sign in with the verified owner account to see your personal pilot offer and invoices.');
          return;
        }
        let emptyDataResult: BillingData | null = null;
        let emptyDataToken = '';
        let lastError = '';
        for (const token of tokens) {
          try {
            const response = await fetch('/api/merchant/billing', {
              headers: { Authorization: `Bearer ${token}` },
              cache: 'no-store'
            });
            const result = await response.json() as Partial<BillingData> & { error?: string };
            if (!response.ok) {
              lastError = result.error || 'Your billing details could not be loaded.';
              continue;
            }
            const nextData = {
              locations: result.locations || [],
              enrollments: result.enrollments || [],
              invoices: result.invoices || [],
              reviews: result.reviews || [],
              paymentAttempts: result.paymentAttempts || [],
              planAccessByLocation: result.planAccessByLocation || {},
              merchantPlanCopy: normalizeMerchantBillingCopy(result.merchantPlanCopy)
            };
            if (nextData.locations.length || nextData.enrollments.length || token === tokens[tokens.length - 1]) {
              if (active) {
                setData(nextData);
                setAccessToken(token);
                setSignedIn(true);
              }
              return;
            }
            emptyDataResult = nextData;
            emptyDataToken = token;
          } catch (requestError) {
            lastError = requestError instanceof Error ? requestError.message : 'Your billing details could not be loaded.';
          }
        }
        if (emptyDataResult && active) {
          setData(emptyDataResult);
          setAccessToken(emptyDataToken);
          setSignedIn(true);
        } else if (active) {
          throw new Error(lastError || 'Your billing details could not be loaded.');
        }
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Your billing details could not be loaded.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void loadBilling();
    return () => { active = false; };
  }, []);

  const locationById = useMemo(() => new Map(data.locations.map(location => [location.id, location])), [data.locations]);
  const hasActivePilot = data.enrollments.some(enrollment =>
    enrollment.status === 'active' && enrollment.created_by !== 'merchant_self_service');
  const hasActivePaidPlan = Object.values(data.planAccessByLocation).some(access =>
    access.accessActive && access.accessSource === 'paid');
  const selectedLocation = data.locations.find(location => location.id === selectedLocationId) || data.locations[0];
  const activeEnrollment = selectedLocation
    ? data.enrollments.find(enrollment => enrollment.application_id === selectedLocation.id && enrollment.status === 'active')
    : undefined;
  const activeSelfServicePlan = activeEnrollment?.created_by === 'merchant_self_service' ? activeEnrollment.plan : null;
  const waitingPilotOffer = selectedLocation && data.enrollments.some(enrollment =>
    enrollment.application_id === selectedLocation.id && ['offered', 'approved'].includes(enrollment.status));
  const today = dateOnly(new Date());
  const pendingSubscriptionInvoice = activeEnrollment && data.invoices.find(invoice =>
    invoice.enrollment_id === activeEnrollment.id
    && invoice.invoice_type === 'subscription'
    && invoice.status === 'pending'
    && (!invoice.period_end || invoice.period_end >= today));
  const pendingSubscriptionPayment = pendingSubscriptionInvoice && data.paymentAttempts.some(attempt =>
    attempt.invoice_id === pendingSubscriptionInvoice.id
    && ['initializing', 'queued', 'unknown', 'review'].includes(attempt.status));

  async function respondToOffer(enrollment: MerchantEnrollment, action: 'accept_offer' | 'decline_offer') {
    if (!accessToken) return;
    const price = calculateMerchantMonthlyPrice(enrollment.monthly_fee_kes, enrollment.monthly_discount_percent);
    if (action === 'accept_offer' && !window.confirm(
      `Accept this offer: ${enrollment.trial_days} days free in exchange for ${getExpectedMerchantPilotReviews(enrollment.trial_days)} weekly feedback reviews, then ${money(price)} per month${enrollment.onboarding_fee_kes > 0 ? `, plus a one-time ${money(enrollment.onboarding_fee_kes)} onboarding fee` : ''}? Your trial starts only when OnlineBar activates it.`
    )) return;
    let note: string | undefined;
    if (action === 'decline_offer') {
      if (!window.confirm('Decline this pilot offer? It will not start a trial or create subscription charges.')) return;
      const enteredNote = window.prompt('Optional note for OnlineBar:', '');
      if (enteredNote === null) return;
      note = enteredNote.trim();
    }

    setWorkingId(enrollment.id);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/merchant/billing', {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, enrollmentId: enrollment.id, note })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Your pilot offer response could not be saved.');

      const billingResponse = await fetch('/api/merchant/billing', {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: 'no-store'
      });
      const billing = await billingResponse.json() as Partial<BillingData> & { error?: string };
      if (!billingResponse.ok) throw new Error(billing.error || 'Your updated billing details could not be loaded.');
      setData({
        locations: billing.locations || [],
        enrollments: billing.enrollments || [],
        invoices: billing.invoices || [],
        reviews: billing.reviews || [],
        paymentAttempts: billing.paymentAttempts || [],
        planAccessByLocation: billing.planAccessByLocation || {},
        merchantPlanCopy: normalizeMerchantBillingCopy(billing.merchantPlanCopy)
      });
      setMessage(action === 'accept_offer'
        ? 'Offer accepted. Your free trial starts when OnlineBar activates it; your start and end dates will appear here.'
        : 'Offer declined. No trial or subscription billing will start for this offer.');
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : 'Your pilot offer response could not be saved.');
    } finally {
      setWorkingId(null);
    }
  }

  function recordWeeklyReview(review: MerchantWeeklyReview) {
    setData(current => ({
      ...current,
      reviews: [review, ...current.reviews.filter(existing => existing.id !== review.id)]
    }));
    setMessage(`Week ${review.review_week} feedback submitted. Thanks for helping improve OnlineBar.`);
  }

  function buyPlan(planId: MerchantBillingPlanId) {
    setError('');
    setMessage('');
    setBankTransferReference('');
    setCheckout({ planId, invoice: null, method: null, mode: 'choose', error: '' });
  }

  function openInvoiceCheckout(invoice: MerchantInvoice) {
    setError('');
    setMessage('');
    setBankTransferReference('');
    setCheckout({ planId: null, invoice, method: null, mode: 'choose', error: '' });
  }

  async function continueCheckout() {
    if (!checkout || !checkout.method) return;
    if (!accessToken) {
      setCheckout(current => current ? { ...current, error: 'Sign in with the verified owner account to continue.' } : current);
      return;
    }
    if (checkout.method === 'bank' && !isMerchantBankTransferReady(data.merchantPlanCopy.bankTransfer)) {
      setCheckout(current => current ? { ...current, error: 'Bank transfer is not available until OnlineBar configures its account details.' } : current);
      return;
    }
    if (checkout.method === 'mpesa' && !paymentPhone.trim()) {
      setCheckout(current => current ? { ...current, error: 'Enter the Kenyan M-Pesa number that should receive the payment prompt.' } : current);
      return;
    }
    if (!checkout.invoice && (!checkout.planId || !selectedLocation)) {
      setCheckout(current => current ? { ...current, error: 'Select an approved business location before creating a subscription invoice.' } : current);
      return;
    }

    const session = checkout;
    setError('');
    setMessage('');
    setCheckout({ ...session, mode: 'sending', error: '' });
    setWorkingId(session.invoice?.id || `plan-${session.planId}`);
    try {
      let invoice = session.invoice;
      if (!invoice) {
        const response = await fetch('/api/merchant/billing', {
          method: 'POST',
          headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'purchase_subscription',
            applicationId: selectedLocation?.id,
            plan: session.planId
          })
        });
        const result = await response.json() as {
          error?: string;
          invoice?: CheckoutInvoice;
        };
        if (!response.ok) throw new Error(result.error || 'The subscription invoice could not be created.');
        if (!result.invoice?.id || !result.invoice.enrollment_id) {
          throw new Error('The invoice may have been created, but its details could not be loaded. Refresh billing before retrying.');
        }
        const createdInvoice: MerchantInvoice = { ...result.invoice, paid_at: null };
        invoice = createdInvoice;
        setData(current => ({
          ...current,
          invoices: [createdInvoice, ...current.invoices.filter(item => item.id !== createdInvoice.id)]
        }));
        setCheckout(current => current ? {
          ...current,
          invoice: createdInvoice,
          mode: 'sending'
        } : current);
      }

      if (session.method === 'bank') {
        setCheckout(current => current ? { ...current, invoice, mode: 'bank_details' } : current);
      } else {
        await payInvoice(invoice);
      }
    } catch (checkoutError) {
      const errorMessage = checkoutError instanceof Error ? checkoutError.message : 'Checkout could not be started.';
      setCheckout(current => current ? { ...current, mode: 'choose', error: errorMessage } : current);
      setError(errorMessage);
    } finally {
      setWorkingId(null);
    }
  }

  async function reportBankTransfer() {
    if (!accessToken || !checkout?.invoice || checkout.method !== 'bank') return;
    const paymentReference = bankTransferReference.trim();
    if (paymentReference.length < 3 || paymentReference.length > 100) {
      setCheckout(current => current ? { ...current, error: 'Enter the transaction reference from your bank receipt.' } : current);
      return;
    }

    setWorkingId(checkout.invoice.id);
    setCheckout(current => current ? { ...current, error: '' } : current);
    try {
      const response = await fetch('/api/merchant/billing', {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'report_bank_transfer',
          invoiceId: checkout.invoice.id,
          paymentReference
        })
      });
      const result = await response.json() as { error?: string; message?: string };
      if (!response.ok) throw new Error(result.error || 'Your bank transfer report could not be recorded.');
      const updatedInvoice = {
        ...checkout.invoice,
        payment_reference: paymentReference,
        payment_method: 'bank',
        note: 'Customer reported a bank transfer; pending administrator verification.'
      };
      setData(current => ({
        ...current,
        invoices: current.invoices.map(invoice => invoice.id === updatedInvoice.id
          ? { ...invoice, ...updatedInvoice }
          : invoice)
      }));
      setCheckout(current => current ? { ...current, invoice: updatedInvoice, mode: 'bank_submitted', error: '' } : current);
      setMessage(result.message || 'Transfer reference recorded. Your invoice remains pending until verified by OnlineBar.');
      try {
        const billingResponse = await fetch('/api/merchant/billing', {
          headers: { Authorization: `Bearer ${accessToken}` },
          cache: 'no-store'
        });
        const billing = await billingResponse.json() as Partial<BillingData> & { error?: string };
        if (!billingResponse.ok) throw new Error(billing.error || 'Billing details could not be refreshed.');
        setData({
          locations: billing.locations || [],
          enrollments: billing.enrollments || [],
          invoices: billing.invoices || [],
          reviews: billing.reviews || [],
          paymentAttempts: billing.paymentAttempts || [],
          planAccessByLocation: billing.planAccessByLocation || {},
          merchantPlanCopy: normalizeMerchantBillingCopy(billing.merchantPlanCopy)
        });
      } catch (refreshError) {
        setError(`Your bank transfer report was recorded, but billing details could not refresh: ${refreshError instanceof Error ? refreshError.message : 'Refresh the page to see the updated invoice.'}`);
      }
    } catch (reportError) {
      const errorMessage = reportError instanceof Error ? reportError.message : 'Your bank transfer report could not be recorded.';
      setCheckout(current => current ? { ...current, error: errorMessage } : current);
    } finally {
      setWorkingId(null);
    }
  }

  async function payInvoice(invoice: Pick<MerchantInvoice, 'id'>) {
    if (!accessToken || !paymentPhone.trim()) {
      throw new Error('Enter the Kenyan M-Pesa number that should receive the payment prompt.');
    }
    setWorkingId(invoice.id);
    setCheckout(current => current?.invoice?.id === invoice.id ? { ...current, mode: 'sending', error: '' } : current);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/merchant/billing', {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'pay_invoice', invoiceId: invoice.id, phone: paymentPhone })
      });
      const result = await response.json() as { error?: string; message?: string };
      if (!response.ok) {
        const errorMessage = result.error || 'The payment prompt could not be started.';
        if (response.status === 400) {
          setCheckout(current => current?.invoice?.id === invoice.id
            ? { ...current, mode: 'choose', error: errorMessage }
            : current);
          setError(errorMessage);
          return;
        }
        throw new Error(errorMessage);
      }
      setCheckout(current => current?.invoice?.id === invoice.id ? { ...current, mode: 'waiting' } : current);
      setMessage(result.message || 'M-Pesa payment prompt sent. Approve it on your phone; payment is confirmed after provider verification.');
      for (let attempt = 0; attempt < 12; attempt += 1) {
        await new Promise(resolve => window.setTimeout(resolve, 5000));
        const billingResponse = await fetch('/api/merchant/billing', {
          headers: { Authorization: `Bearer ${accessToken}` },
          cache: 'no-store'
        });
        const billing = await billingResponse.json() as Partial<BillingData> & { error?: string };
        if (!billingResponse.ok) throw new Error(billing.error || 'Payment was sent, but its status could not be refreshed.');
        const nextData = {
          locations: billing.locations || [],
          enrollments: billing.enrollments || [],
          invoices: billing.invoices || [],
          reviews: billing.reviews || [],
          paymentAttempts: billing.paymentAttempts || [],
          planAccessByLocation: billing.planAccessByLocation || {},
          merchantPlanCopy: normalizeMerchantBillingCopy(billing.merchantPlanCopy)
        };
        setData(nextData);
        const currentInvoice = nextData.invoices.find(current => current.id === invoice.id);
        const currentAttempt = nextData.paymentAttempts.find(current => current.invoice_id === invoice.id);
        if (currentInvoice?.status === 'paid') {
          setCheckout(current => current?.invoice?.id === invoice.id ? { ...current, mode: 'paid' } : current);
          setMessage(`Payment received and verified for invoice ${currentInvoice.invoice_number}. Your receipt is saved below.`);
          return;
        }
        if (currentAttempt?.status === 'failed') {
          setCheckout(current => current?.invoice?.id === invoice.id ? { ...current, mode: 'failed' } : current);
          setMessage('PayHero reports that this payment attempt failed. No payment was confirmed. Check your M-Pesa messages before retrying.');
          return;
        }
        if (currentAttempt?.status === 'review') {
          setCheckout(current => current?.invoice?.id === invoice.id ? { ...current, mode: 'review' } : current);
          setMessage('Payment details need OnlineBar reconciliation. Do not retry this invoice until the review is complete.');
          return;
        }
      }
      setCheckout(current => current?.invoice?.id === invoice.id ? { ...current, mode: 'waiting' } : current);
      setMessage('The M-Pesa prompt was sent, but PayHero has not confirmed the result yet. Check your phone and use “Refresh payment status” below; do not start another prompt while this one is pending.');
    } catch (paymentError) {
      const errorMessage = paymentError instanceof Error ? paymentError.message : 'The payment prompt could not be started.';
      setCheckout(current => current?.invoice?.id === invoice.id
        ? { ...current, mode: 'waiting', error: errorMessage }
        : current);
      setError(errorMessage);
    } finally {
      setWorkingId(null);
    }
  }

  async function refreshPaymentStatus(invoiceId: string) {
    if (!accessToken) return;
    setWorkingId(invoiceId);
    setError('');
    try {
      const response = await fetch('/api/merchant/billing', {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: 'no-store'
      });
      const billing = await response.json() as Partial<BillingData> & { error?: string };
      if (!response.ok) throw new Error(billing.error || 'Payment status could not be refreshed.');
      const nextData = {
        locations: billing.locations || [],
        enrollments: billing.enrollments || [],
        invoices: billing.invoices || [],
        reviews: billing.reviews || [],
        paymentAttempts: billing.paymentAttempts || [],
        planAccessByLocation: billing.planAccessByLocation || {},
        merchantPlanCopy: normalizeMerchantBillingCopy(billing.merchantPlanCopy)
      };
      setData(nextData);
      const invoice = nextData.invoices.find(current => current.id === invoiceId);
      const paymentAttempt = nextData.paymentAttempts.find(current => current.invoice_id === invoiceId);
      if (invoice?.status === 'paid') {
        setCheckout(current => current?.invoice?.id === invoiceId ? { ...current, invoice, mode: 'paid' } : current);
        setMessage(`Payment received and verified for invoice ${invoice.invoice_number}. Your receipt is saved below.`);
      } else if (paymentAttempt?.status === 'failed') {
        setCheckout(current => current?.invoice?.id === invoiceId ? { ...current, ...(invoice ? { invoice } : {}), mode: 'failed' } : current);
        setMessage('PayHero reports that this payment attempt failed. No payment was confirmed. Check your M-Pesa messages before retrying.');
      } else if (paymentAttempt?.status === 'review' || paymentAttempt?.status === 'unknown') {
        setCheckout(current => current?.invoice?.id === invoiceId ? { ...current, ...(invoice ? { invoice } : {}), mode: 'review' } : current);
        setMessage('Payment status needs OnlineBar reconciliation. Do not retry this invoice until it has been reviewed.');
      } else if (paymentAttempt?.status === 'queued' || paymentAttempt?.status === 'initializing') {
        setCheckout(current => current?.invoice?.id === invoiceId ? { ...current, ...(invoice ? { invoice } : {}), mode: 'waiting' } : current);
        setMessage('The M-Pesa prompt is still awaiting a result. Approve it on your phone and refresh again after payment.');
      } else {
        setMessage('No payment prompt is currently recorded for this invoice. You can start payment from the invoice below.');
      }
    } catch (refreshError) {
      setError(refreshError instanceof Error ? refreshError.message : 'Payment status could not be refreshed.');
    } finally {
      setWorkingId(null);
    }
  }

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8 text-slate-950 sm:px-7">
      <div className="mx-auto max-w-7xl space-y-7">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <Link href="/merchant/network" className="mb-3 inline-flex items-center gap-2 text-sm font-bold text-slate-500 hover:text-primary">
              <ArrowLeft size={16} /> Partner Workspace
            </Link>
            <p className="text-xs font-black uppercase tracking-[0.2em] text-amber-800">Clear pricing · no surprise fees</p>
            <h1 className="mt-2 text-3xl font-black tracking-tight sm:text-4xl">Plans & billing</h1>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">
              Compare the standard plans and see the exact terms attached to your merchant account.
            </p>
          </div>
          <Link href="/merchant/business" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold hover:bg-slate-100">
            Business locations
          </Link>
        </header>

        <section className="rounded-3xl border border-amber-200 bg-amber-50 p-5 sm:p-7">
          <div className="flex items-start gap-3">
            <CalendarDays className="mt-1 shrink-0 text-amber-800" size={22} />
            <div>
              <h2 className="text-xl font-black text-slate-950">Pilot offer: {MERCHANT_TRIAL_DAYS} days free in exchange for weekly feedback</h2>
              <p className="mt-2 max-w-4xl text-sm leading-6 text-slate-800">
                This admin-managed pilot is separate from the paid plans below. Your {MERCHANT_TRIAL_DAYS}-day trial starts after you accept a written offer and OnlineBar activates it. During the pilot, submit one review every {MERCHANT_REVIEW_INTERVAL_DAYS} days: rate your experience and tell us what worked well, what needs fixing, what to add, and what to remove. That is {getExpectedMerchantPilotReviews(MERCHANT_TRIAL_DAYS)} weekly reviews during the {MERCHANT_TRIAL_DAYS}-day trial.
              </p>
              <p className="mt-2 text-xs font-semibold text-slate-800">
                Your exact monthly price and any one-time onboarding fee are shown before you accept. No subscription fee is due during the trial. We do not automatically charge your M-Pesa or bank account.
              </p>
            </div>
          </div>
        </section>

        <section id="plans">
          <div className="mb-4">
            <h2 className="text-2xl font-black">Choose the right size for your bar</h2>
            <p className="mt-1 text-sm text-slate-600">Choose a plan to review your invoice and payment options. Pay by an M-Pesa phone prompt or bank transfer when bank details are available.</p>
            <p className="mt-2 text-xs leading-5 text-slate-500">The admin may set a different monthly price or onboarding fee in your written offer. Growth customer insights and in-app promotions unlock only while your Growth or Multi-location trial or paid subscription is active. Promotions are in-app only; external ad-network placements, SMS, and email campaigns are not included.</p>
          </div>
          <div className="mb-4 grid gap-3 rounded-2xl border border-slate-200 bg-white p-4">
            <label className="text-xs font-black uppercase tracking-wide text-slate-500">
              Approved business
              <select
                value={selectedLocation?.id || ''}
                onChange={event => setSelectedLocationId(event.target.value)}
                disabled={!data.locations.length}
                className="mt-2 h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold normal-case text-slate-900 disabled:bg-slate-100"
              >
                {!data.locations.length && <option value="">{signedIn ? 'No approved location linked to this account' : 'Sign in with an approved owner account'}</option>}
                {data.locations.map(location => (
                  <option key={location.id} value={location.id}>{location.trading_name || location.business_name}</option>
                ))}
              </select>
            </label>
            <p className="text-xs leading-5 text-slate-600 sm:col-span-2">
              Each payment covers one month and is not auto-renewed. Paid features turn on only after payment is verified; at expiry, access pauses until you renew.
            </p>
          </div>
          <div className="grid gap-4 lg:grid-cols-3">
            {merchantBillingPlans.map((plan, index) => (
              <article key={plan.id} className={`rounded-3xl border bg-white p-5 shadow-sm ${index === 1 ? 'border-amber-400 ring-2 ring-amber-100' : 'border-slate-200'}`}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-black uppercase tracking-wide text-amber-800">{plan.locationAllowance}</p>
                    <h3 className="mt-1 text-xl font-black">{plan.name}</h3>
                  </div>
                  {index === 1 && <span className="rounded-full bg-amber-100 px-3 py-1 text-[10px] font-black uppercase text-amber-950">Popular</span>}
                </div>
                <p className="mt-5">
                  <span className="text-3xl font-black">{money(data.merchantPlanCopy.planMonthlyPricesKes[plan.id])}</span>
                  <span className="text-sm font-semibold text-slate-500"> / month</span>
                </p>
                <p className="mt-4 rounded-xl bg-amber-50 px-3 py-2 text-xs font-bold text-slate-900">One month prepaid · access after verified payment</p>
                <ul className="mt-4 space-y-3">
                  {data.merchantPlanCopy.planBenefits[plan.id].map(benefit => (
                    <li key={benefit} className="flex gap-2 text-sm leading-5 text-slate-700">
                      <BadgeCheck size={16} className="mt-0.5 shrink-0 text-amber-800" />{benefit}
                    </li>
                  ))}
                </ul>
                <p className="mt-4 border-t border-slate-100 pt-4 text-xs leading-5 text-slate-500">
                  No setup fee on self-service purchases. Pilot offers may have separately disclosed onboarding terms.
                </p>
                <button
                  type="button"
                  disabled={
                    loading
                    || workingId !== null
                    || !signedIn
                    || !selectedLocation
                    || Boolean(waitingPilotOffer)
                    || Boolean(activeEnrollment && activeEnrollment.created_by !== 'merchant_self_service')
                    || Boolean(activeSelfServicePlan && activeSelfServicePlan !== plan.id)
                    || Boolean(pendingSubscriptionPayment)
                  }
                  onClick={() => void buyPlan(plan.id)}
                  className="mt-4 inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-primary px-4 text-sm font-black text-slate-950 hover:bg-amber-500 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {workingId === `plan-${plan.id}` ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CreditCard className="mr-2 h-4 w-4" />}
                  {workingId === `plan-${plan.id}` ? 'Preparing invoice…' : pendingSubscriptionInvoice ? 'Pay / continue this plan' : activeSelfServicePlan === plan.id ? 'Renew this plan' : 'Choose plan'}
                </button>
              </article>
            ))}
          </div>
          <p className="mt-3 text-xs leading-5 text-slate-500">
            These are standard prices for self-service purchases. You will review the amount and choose how to pay before any payment starts. Existing pilot offers and invoices retain their own agreed terms.
          </p>
        </section>

        {signedIn && data.locations.length > 0 && (
          <section className="rounded-2xl border border-slate-200 bg-white p-5">
            <h2 className="text-xl font-black">Your plan permissions and services</h2>
            <p className="mt-1 text-sm text-slate-600">These permissions are checked by the service APIs, not just shown in this list. Premium access is active only during an approved trial or a verified, current paid period.</p>
            <div className="mt-4 grid gap-3 md:grid-cols-2">
              {data.locations.map(location => {
                const access = data.planAccessByLocation[location.id];
                return (
                  <article key={location.id} className="rounded-xl bg-slate-50 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-black">{location.trading_name || location.business_name}</h3>
                      <span className={`rounded-full px-3 py-1 text-xs font-black ${access?.accessActive ? 'bg-emerald-100 text-emerald-900' : 'bg-slate-200 text-slate-700'}`}>
                        {access?.accessActive ? `${access.planName} · ${access.accessSource}` : 'No active subscription'}
                      </span>
                    </div>
                    <ul className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
                      {Object.entries(merchantFeatures).map(([feature, service]) => (
                        <li key={feature} className={`flex items-center justify-between gap-2 rounded-lg p-2 ${access?.features[feature] ? 'bg-emerald-50 font-semibold text-emerald-900' : 'text-slate-500'}`}>
                          <span>{access?.features[feature] ? '✓' : '–'} {service.label}</span>
                          {access?.features[feature]
                            ? <Link href={service.href} className="shrink-0 text-xs font-black underline">Open</Link>
                            : <Link href="#plans" className="shrink-0 text-xs font-bold underline">View plans</Link>}
                        </li>
                      ))}
                    </ul>
                  </article>
                );
              })}
            </div>
            <p className="mt-3 text-xs leading-5 text-slate-500">
              Rider tracking is Growth and Multi-location only. It shows a fresh, rounded position for your active deliveries; route history is not retained.
            </p>
          </section>
        )}

        {error && (
          <div role="status" className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
            {error}
            {!signedIn && <Link href="/merchant/network" className="ml-2 font-black underline">Sign in</Link>}
          </div>
        )}
        {message && <div role="status" className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm leading-6 text-emerald-950">{message}</div>}

        <section>
          <div className="mb-4 flex items-center gap-2">
            <CircleDollarSign size={20} className="text-emerald-700" />
            <h2 className="text-2xl font-black">Your offer and invoices</h2>
          </div>
          {loading && <div className="rounded-2xl bg-white p-8 text-center text-sm text-slate-500"><Loader2 size={20} className="mx-auto mb-2 animate-spin" />Loading your billing details…</div>}
          {!loading && signedIn && !error && data.locations.length === 0 && (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 text-sm leading-6 text-slate-600">
              <Store size={20} className="mb-2 text-slate-400" />
              No approved merchant location is linked to this owner account yet. Once your application is approved, your offer and trial details will appear here.
            </div>
          )}
          {!loading && signedIn && !error && data.locations.length > 0 && data.enrollments.length === 0 && (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 text-sm leading-6 text-slate-600">
              No pilot offer has been added yet. You can start a paid subscription using the plan cards above, or wait for an admin-managed pilot offer. A pilot trial begins only after you accept its written terms and OnlineBar activates it.
            </div>
          )}
          {!loading && !signedIn && !error && (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 text-sm leading-6 text-slate-600">
              Sign in with the verified owner account to see your offer, trial dates, and invoices.
              <Link href="/merchant/network" className="ml-2 font-black text-primary underline">Sign in</Link>
            </div>
          )}

          {!loading && !error && data.enrollments.length > 0 && (
            <div className="space-y-4">
              {data.enrollments.map(enrollment => {
                const location = locationById.get(enrollment.application_id);
                const plan = merchantBillingPlans.find(item => item.id === enrollment.plan);
                const monthlyPrice = calculateMerchantMonthlyPrice(enrollment.monthly_fee_kes, enrollment.monthly_discount_percent);
                const invoices = data.invoices.filter(invoice => invoice.enrollment_id === enrollment.id);
                const reviews = data.reviews.filter(review => review.enrollment_id === enrollment.id);
                const selfService = enrollment.created_by === 'merchant_self_service';
                const currentAccess = data.planAccessByLocation[enrollment.application_id];
                const selfServiceAccessActive = Boolean(currentAccess?.accessActive && currentAccess.accessSource === 'paid');
                const trialEnd = enrollment.activated_at
                  ? addDays(dateOnly(new Date(enrollment.activated_at)), enrollment.trial_days)
                  : null;
                const trialIsActive = Boolean(trialEnd && dateOnly(new Date()) < trialEnd);
                const expectedReviews = getExpectedMerchantPilotReviews(enrollment.trial_days);
                const dueReviewCount = enrollment.activated_at
                  ? Math.max(0, Math.min(expectedReviews, Math.floor((Date.now() - new Date(enrollment.activated_at).getTime()) / (MERCHANT_REVIEW_INTERVAL_DAYS * 24 * 60 * 60 * 1000))))
                  : 0;
                const submittedWeeks = new Set(reviews.map(review => review.review_week));
                const dueReviewWeeks = Array.from({ length: dueReviewCount }, (_, index) => index + 1)
                  .filter(week => !submittedWeeks.has(week));
                return (
                  <article key={enrollment.id} className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-xs font-black uppercase tracking-wide text-emerald-700">{plan?.name || enrollment.plan}</p>
                        <h3 className="mt-1 text-xl font-black">{location?.trading_name || location?.business_name || 'Merchant location'}</h3>
                      </div>
                      <span className={`rounded-full px-3 py-1.5 text-xs font-black ${selfService ? selfServiceAccessActive ? 'bg-emerald-100 text-emerald-900' : 'bg-amber-100 text-amber-900' : enrollment.status === 'active' ? 'bg-emerald-100 text-emerald-900' : enrollment.status === 'offered' ? 'bg-amber-100 text-amber-900' : 'bg-slate-100 text-slate-700'}`}>
                        {selfService
                          ? selfServiceAccessActive ? 'Subscription active' : 'Payment required'
                          : enrollmentLabel(enrollment.status)}
                      </span>
                    </div>

                    <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <div className="rounded-xl bg-slate-50 p-3">
                        <p className="text-[10px] font-black uppercase text-slate-500">Standard monthly price</p>
                        <p className="mt-1 font-black">{money(enrollment.monthly_fee_kes)}</p>
                      </div>
                      <div className="rounded-xl bg-emerald-50 p-3">
                        <p className="text-[10px] font-black uppercase text-emerald-800">Your monthly price after discount</p>
                        <p className="mt-1 font-black text-emerald-950">{money(monthlyPrice)} / month</p>
                        {enrollment.monthly_discount_percent > 0 && <p className="mt-1 text-[11px] text-emerald-800">{enrollment.monthly_discount_percent}% pilot discount</p>}
                      </div>
                      <div className="rounded-xl bg-slate-50 p-3">
                        <p className="text-[10px] font-black uppercase text-slate-500">One-time onboarding fee</p>
                        <p className="mt-1 font-black">{enrollment.onboarding_fee_kes === 0 ? 'None' : money(enrollment.onboarding_fee_kes)}</p>
                      </div>
                      <div className="rounded-xl bg-slate-50 p-3">
                        <p className="text-[10px] font-black uppercase text-slate-500">Trial</p>
                        <p className="mt-1 font-black">{selfService ? 'None · prepaid' : `${enrollment.trial_days} days free`}</p>
                      </div>
                    </div>

                    {enrollment.status === 'offered' && (
                      <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-5 text-amber-950">
                        <p>Review the proposed charges and the weekly feedback commitment: one review every 7 days, for {getExpectedMerchantPilotReviews(enrollment.trial_days)} reviews. Your free trial starts only after acceptance and OnlineBar activation.</p>
                        <div className="mt-3 flex flex-wrap gap-2">
                          <button type="button" disabled={workingId !== null} onClick={() => void respondToOffer(enrollment, 'accept_offer')} className="inline-flex min-h-10 items-center rounded-xl bg-emerald-700 px-4 text-xs font-black uppercase tracking-wide text-white disabled:opacity-50">
                            {workingId === enrollment.id && <Loader2 size={14} className="mr-2 animate-spin" />}
                            Accept these terms
                          </button>
                          <button type="button" disabled={workingId !== null} onClick={() => void respondToOffer(enrollment, 'decline_offer')} className="inline-flex min-h-10 items-center rounded-xl border border-rose-300 bg-white px-4 text-xs font-black uppercase tracking-wide text-rose-800 disabled:opacity-50">
                            Decline offer
                          </button>
                        </div>
                      </div>
                    )}
                    {enrollment.status === 'approved' && (
                      <p className="mt-4 rounded-xl border border-sky-200 bg-sky-50 p-3 text-sm leading-5 text-sky-950">
                        You accepted these terms, including the weekly feedback reviews. Your {enrollment.trial_days}-day trial starts when OnlineBar activates your pilot.
                      </p>
                    )}
                    {!selfService && enrollment.status === 'active' && trialEnd && (
                      <div className={`mt-4 rounded-xl border p-4 ${trialIsActive ? 'border-emerald-200 bg-emerald-50' : 'border-amber-200 bg-amber-50'}`}>
                        <p className="font-black">{trialIsActive ? 'Your free trial is active' : 'Your free trial period has ended'}</p>
                        <p className="mt-1 text-sm leading-5">
                          Trial ends {formatDate(trialEnd)}. Your post-trial subscription is {money(monthlyPrice)} per month, starting {formatDate(trialEnd)}.
                        </p>
                        <p className="mt-2 text-xs leading-5">We do not automatically debit you. A monthly invoice and its due date will appear below when issued.</p>
                      </div>
                    )}
                    {!selfService && enrollment.status === 'active' && (
                      <section className="mt-5 rounded-2xl border border-sky-200 bg-sky-50 p-4">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <h4 className="font-black text-sky-950">Weekly pilot feedback</h4>
                            <p className="mt-1 text-sm text-sky-900">
                              {reviews.length} of {expectedReviews} reviews submitted. Reviews open every {MERCHANT_REVIEW_INTERVAL_DAYS} days during your {enrollment.trial_days}-day pilot.
                            </p>
                          </div>
                          {dueReviewWeeks.length > 0 && <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-black text-amber-900">{dueReviewWeeks.length} due</span>}
                        </div>
                        {dueReviewWeeks.length > 0 ? (
                          <div className="mt-4 space-y-3">
                            {dueReviewWeeks.map(week => (
                              <WeeklyReviewForm
                                key={`${enrollment.id}-${week}`}
                                enrollmentId={enrollment.id}
                                weekNumber={week}
                                accessToken={accessToken}
                                onSubmitted={recordWeeklyReview}
                              />
                            ))}
                          </div>
                        ) : reviews.length >= expectedReviews ? (
                          <p className="mt-3 text-sm font-semibold text-emerald-800">All weekly reviews are complete. Thank you for your feedback.</p>
                        ) : enrollment.activated_at ? (
                          <p className="mt-3 text-sm text-sky-900">
                            Your next review opens {formatDate(addDays(dateOnly(new Date(enrollment.activated_at)), (reviews.length + 1) * MERCHANT_REVIEW_INTERVAL_DAYS))}.
                          </p>
                        ) : null}
                      </section>
                    )}
                    {reviews.length > 0 && (
                      <div className="mt-4 space-y-2">
                        <h4 className="text-sm font-black">Submitted feedback</h4>
                        {reviews.map(review => (
                          <article key={review.id} className="rounded-xl border border-slate-100 bg-slate-50 p-3 text-sm">
                            <p className="font-bold">Week {review.review_week} · Experience {review.overall_rating}/5 · {formatDate(dateOnly(new Date(review.submitted_at)))}</p>
                            <p className="mt-2"><strong>Worked well:</strong> {review.worked_well}</p>
                            <p className="mt-1"><strong>Needs fixing:</strong> {review.needs_fixing}</p>
                            <p className="mt-1"><strong>Add:</strong> {review.would_add}</p>
                            <p className="mt-1"><strong>Remove:</strong> {review.would_remove}</p>
                          </article>
                        ))}
                      </div>
                    )}
                    {['rejected', 'completed', 'cancelled'].includes(enrollment.status) && (
                      <p className="mt-4 rounded-xl bg-slate-50 p-3 text-sm text-slate-600">This pilot is not active. No future subscription invoices will be created for this offer.</p>
                    )}

                    <div className="mt-5 border-t border-slate-100 pt-4">
                      <h4 className="flex items-center gap-2 font-black"><CreditCard size={16} /> Invoices</h4>
                      {invoices.length === 0
                        ? <p className="mt-2 text-sm text-slate-500">{enrollment.status === 'active' && !trialIsActive ? 'No subscription invoice has been issued yet.' : 'No invoices have been issued.'}</p>
                        : <div className="mt-3 space-y-2">
                          {invoices.map(invoice => {
                            const paymentAttempt = data.paymentAttempts.find(attempt => attempt.invoice_id === invoice.id);
                            const paymentPending = paymentAttempt && ['initializing', 'queued'].includes(paymentAttempt.status);
                            const paymentNeedsReview = paymentAttempt && ['unknown', 'review'].includes(paymentAttempt.status);
                            const expiredSelfServiceInvoice = selfService
                              && invoice.invoice_type === 'subscription'
                              && Boolean(invoice.period_end && invoice.period_end < today);
                            return (
                            <div key={invoice.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-100 p-3">
                              <div>
                                <p className="text-sm font-bold">{invoice.invoice_number} · {invoice.invoice_type === 'onboarding_fee' ? 'One-time onboarding' : 'Monthly subscription'} · {money(invoice.amount_kes)}</p>
                                <p className="mt-1 text-xs text-slate-500">
                                  Due {formatDate(invoice.due_date)}
                                  {invoice.period_start && invoice.period_end ? ` · Coverage ${formatDate(invoice.period_start)} – ${formatDate(invoice.period_end)}` : ''}
                                  {invoice.payment_reference ? ` · ${invoice.payment_method?.toUpperCase()} reference ${invoice.payment_reference}` : ''}
                                </p>
                                {invoice.note && <p className="mt-1 text-xs text-slate-500">{invoice.note}</p>}
                                {invoice.status === 'paid' && (
                                  <p role="status" className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-900">
                                    Payment received and verified. {invoice.paid_at ? `Confirmed ${new Date(invoice.paid_at).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' })}.` : 'Your payment is confirmed.'}
                                  </p>
                                )}
                                {invoice.status === 'pending' && invoice.payment_method === 'bank' && invoice.payment_reference && (
                                  <p role="status" className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs font-bold text-amber-950">
                                    Bank transfer reported · reference is unverified · your subscription stays inactive until Finance confirms receipt.
                                  </p>
                                )}
                                {paymentPending && <p role="status" className="mt-1 text-xs font-semibold text-amber-800">M-Pesa prompt sent. Approve the request on your phone; do not start another payment while it is pending.</p>}
                                {paymentNeedsReview && <p role="status" className="mt-1 text-xs font-semibold text-rose-800">Payment status needs OnlineBar review. Do not retry until it is reconciled.</p>}
                                {paymentAttempt?.status === 'failed' && <p role="status" className="mt-1 text-xs font-semibold text-rose-700">PayHero reports that the last attempt failed. Check your M-Pesa messages before trying again.</p>}
                                {expiredSelfServiceInvoice && invoice.status === 'pending' && <p className="mt-1 text-xs font-semibold text-rose-800">This billing period expired. Choose the plan above to create a current invoice; contact OnlineBar first if a payment is still being confirmed.</p>}
                              </div>
                              <span className={`rounded-full px-3 py-1 text-xs font-black ${invoice.status === 'paid' ? 'bg-emerald-100 text-emerald-900' : invoice.status === 'pending' && invoice.due_date < dateOnly(new Date()) ? 'bg-rose-100 text-rose-900' : invoice.status === 'pending' ? 'bg-amber-100 text-amber-900' : 'bg-slate-100 text-slate-700'}`}>
                                {invoiceLabel(invoice)}
                              </span>
                              {invoice.status === 'pending' && !expiredSelfServiceInvoice && !paymentPending && !paymentNeedsReview
                                && !(invoice.payment_method === 'bank' && invoice.payment_reference) && (
                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={workingId !== null}
                                    onClick={() => openInvoiceCheckout(invoice)}
                                    className="inline-flex min-h-10 items-center rounded-lg bg-primary px-3 text-xs font-black text-slate-950 hover:bg-amber-500 disabled:opacity-50"
                                  >
                                    <CreditCard size={14} className="mr-2" />
                                    Choose payment method
                                  </button>
                                </div>
                              )}
                              {invoice.status === 'pending' && (paymentPending || paymentNeedsReview) && (
                                <button
                                  type="button"
                                  disabled={workingId !== null}
                                  onClick={() => void refreshPaymentStatus(invoice.id)}
                                  className="min-h-10 rounded-lg border border-slate-300 px-3 text-xs font-bold text-slate-700 disabled:opacity-50"
                                >
                                  {workingId === invoice.id ? 'Checking…' : 'Refresh payment status'}
                                </button>
                              )}
                            </div>
                          );})}
                        </div>}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {!hasActivePilot && !hasActivePaidPlan && data.enrollments.length > 0 && <p className="text-xs text-slate-500">Your account has no active pilot or paid subscription. A self-service plan becomes active only after its invoice is verified as paid.</p>}
      </div>

      {checkout && (
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/65 p-3 backdrop-blur-sm sm:p-6"
          onClick={() => setCheckout(null)}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="merchant-checkout-title"
            onClick={event => event.stopPropagation()}
            className="merchant-checkout-enter max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-white/60 bg-white shadow-2xl"
          >
            <header className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-slate-100 bg-white/95 p-5 backdrop-blur sm:p-7">
              <div>
                <p className="text-xs font-black uppercase tracking-[0.18em] text-amber-800">Secure merchant checkout</p>
                <h2 id="merchant-checkout-title" className="mt-1 text-2xl font-black tracking-tight text-slate-950">
                  {checkout.mode === 'paid' ? 'Payment confirmed' : checkout.mode === 'bank_submitted' ? 'Transfer reported' : 'Complete your payment'}
                </h2>
                <p className="mt-1 text-sm text-slate-600">Choose a payment method. Your account is activated only after payment verification.</p>
              </div>
              <button
                type="button"
                onClick={() => setCheckout(null)}
                aria-label="Close checkout"
                className="rounded-full border border-slate-200 p-2 text-slate-600 transition hover:bg-slate-100"
              >
                <X size={20} />
              </button>
            </header>

            <div className="space-y-5 p-5 sm:p-7">
              <div className="grid gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 sm:grid-cols-2">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-wide text-amber-900">Business</p>
                  <p className="mt-1 font-bold text-slate-950">{selectedLocation?.trading_name || selectedLocation?.business_name || 'Approved merchant location'}</p>
                </div>
                <div>
                  <p className="text-[10px] font-black uppercase tracking-wide text-amber-900">Amount due</p>
                  <p className="mt-1 text-xl font-black text-slate-950">
                    {checkout.invoice
                      ? money(checkout.invoice.amount_kes)
                      : checkout.planId
                        ? money(data.merchantPlanCopy.planMonthlyPricesKes[checkout.planId])
                        : '—'}
                    <span className="ml-1 text-xs font-semibold text-slate-600">KES · one month</span>
                  </p>
                </div>
                {checkout.invoice && (
                  <div className="sm:col-span-2">
                    <p className="text-[10px] font-black uppercase tracking-wide text-amber-900">Invoice</p>
                    <p className="mt-1 text-sm font-bold text-slate-900">{checkout.invoice.invoice_number} · due {formatDate(checkout.invoice.due_date)}</p>
                  </div>
                )}
              </div>

              {checkout.mode === 'choose' && (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <button
                      type="button"
                      aria-pressed={checkout.method === 'mpesa'}
                      onClick={() => setCheckout(current => current ? { ...current, method: 'mpesa', error: '' } : current)}
                      className={`rounded-2xl border p-4 text-left transition ${checkout.method === 'mpesa' ? 'border-amber-500 bg-amber-50 ring-2 ring-amber-200' : 'border-slate-200 hover:border-amber-300 hover:bg-slate-50'}`}
                    >
                      <span className="flex items-center justify-between gap-3">
                        <span className="flex items-center gap-3">
                          <span className="rounded-xl bg-white p-2 text-emerald-700 shadow-sm"><Smartphone size={21} /></span>
                          <span>
                            <span className="block font-black text-slate-950">M-Pesa prompt</span>
                            <span className="mt-1 block text-xs text-slate-600">Approve securely on your phone</span>
                          </span>
                        </span>
                        {checkout.method === 'mpesa' && <CheckCircle2 className="text-amber-800" size={20} />}
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-pressed={checkout.method === 'bank'}
                      disabled={!isMerchantBankTransferReady(data.merchantPlanCopy.bankTransfer)}
                      onClick={() => setCheckout(current => current ? { ...current, method: 'bank', error: '' } : current)}
                      className={`rounded-2xl border p-4 text-left transition disabled:cursor-not-allowed disabled:bg-slate-50 disabled:opacity-70 ${checkout.method === 'bank' ? 'border-amber-500 bg-amber-50 ring-2 ring-amber-200' : 'border-slate-200 hover:border-amber-300 hover:bg-slate-50'}`}
                    >
                      <span className="flex items-center justify-between gap-3">
                        <span className="flex items-center gap-3">
                          <span className="rounded-xl bg-white p-2 text-amber-800 shadow-sm"><Landmark size={21} /></span>
                          <span>
                            <span className="block font-black text-slate-950">Bank transfer</span>
                            <span className="mt-1 block text-xs text-slate-600">
                              {isMerchantBankTransferReady(data.merchantPlanCopy.bankTransfer) ? 'Use the account instructions' : 'Not configured yet'}
                            </span>
                          </span>
                        </span>
                        {checkout.method === 'bank' && <CheckCircle2 className="text-amber-800" size={20} />}
                      </span>
                    </button>
                  </div>

                  {checkout.method === 'mpesa' && (
                    <label className="block text-sm font-bold text-slate-800">
                      Kenyan M-Pesa phone number
                      <input
                        type="tel"
                        inputMode="tel"
                        autoComplete="tel"
                        value={paymentPhone}
                        onChange={event => setPaymentPhone(event.target.value)}
                        placeholder="+254 7XX XXX XXX"
                        className="mt-2 h-12 w-full rounded-xl border border-slate-300 px-4 text-base font-semibold text-slate-950 outline-none transition focus:border-amber-500 focus:ring-2 focus:ring-amber-100"
                      />
                      <span className="mt-1 block text-xs font-normal text-slate-500">We will send a payment request to this number. You must approve it; we never debit automatically.</span>
                    </label>
                  )}

                  {!isMerchantBankTransferReady(data.merchantPlanCopy.bankTransfer) && (
                    <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm leading-5 text-slate-600">
                      Bank transfer instructions are not available yet. Choose M-Pesa or contact <Link href="/merchant/support" className="font-bold text-amber-900 underline">merchant support</Link>.
                    </p>
                  )}
                  {checkout.error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-semibold text-rose-800">{checkout.error}</p>}

                  <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-between">
                    <button type="button" onClick={() => setCheckout(null)} className="min-h-11 rounded-xl border border-slate-300 px-5 text-sm font-bold text-slate-700 hover:bg-slate-50">
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={!checkout.method || (checkout.method === 'mpesa' && !paymentPhone.trim()) || workingId !== null}
                      onClick={() => void continueCheckout()}
                      className="inline-flex min-h-11 items-center justify-center rounded-xl bg-primary px-5 text-sm font-black text-slate-950 transition hover:bg-amber-500 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Continue
                      <ArrowRight size={17} className="ml-2" />
                    </button>
                  </div>
                </>
              )}

              {checkout.mode === 'sending' && (
                <div role="status" className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-center">
                  <Loader2 className="mx-auto h-9 w-9 animate-spin text-amber-800" />
                  <h3 className="mt-3 text-lg font-black text-slate-950">{checkout.method === 'bank' ? 'Preparing your bank transfer invoice' : 'Sending your M-Pesa prompt'}</h3>
                  <p className="mt-1 text-sm text-slate-700">Keep this page open while we safely prepare the invoice and payment instructions.</p>
                </div>
              )}

              {checkout.mode === 'waiting' && (
                <div role="status" className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
                  <div className="flex items-start gap-3">
                    <Smartphone className="mt-1 shrink-0 text-amber-800" size={22} />
                    <div>
                      <h3 className="font-black text-slate-950">Approve the request on your phone</h3>
                      <p className="mt-1 text-sm leading-5 text-slate-700">We are waiting for PayHero to verify payment. Keep the invoice open and do not send another payment while this one is pending.</p>
                    </div>
                  </div>
                  {checkout.error && <p className="mt-3 rounded-lg bg-white p-3 text-sm font-semibold text-rose-800">{checkout.error}</p>}
                  {checkout.invoice && (
                    <button
                      type="button"
                      disabled={workingId !== null}
                      onClick={() => checkout.invoice && void refreshPaymentStatus(checkout.invoice.id)}
                      className="mt-4 inline-flex min-h-10 items-center rounded-xl border border-amber-300 bg-white px-4 text-sm font-bold text-slate-900 disabled:opacity-50"
                    >
                      {workingId === checkout.invoice.id ? <Loader2 size={15} className="mr-2 animate-spin" /> : <ArrowRight size={15} className="mr-2" />}
                      Refresh payment status
                    </button>
                  )}
                </div>
              )}

              {checkout.mode === 'failed' && (
                <div role="status" className="rounded-2xl border border-rose-200 bg-rose-50 p-5">
                  <h3 className="font-black text-rose-950">This M-Pesa attempt failed</h3>
                  <p className="mt-1 text-sm leading-5 text-rose-900">No payment was confirmed. Check your M-Pesa messages before trying again.</p>
                  {checkout.invoice && (
                    <button
                      type="button"
                      disabled={workingId !== null}
                      onClick={() => setCheckout(current => current ? { ...current, mode: 'choose', method: 'mpesa', error: '' } : current)}
                      className="mt-4 min-h-10 rounded-xl bg-primary px-4 text-sm font-black text-slate-950 hover:bg-amber-500 disabled:opacity-50"
                    >
                      Try M-Pesa again
                    </button>
                  )}
                </div>
              )}

              {checkout.mode === 'review' && (
                <div role="status" className="rounded-2xl border border-rose-200 bg-rose-50 p-5">
                  <h3 className="font-black text-rose-950">Payment needs OnlineBar review</h3>
                  <p className="mt-1 text-sm leading-5 text-rose-900">Do not retry or use another method for this invoice until the payment status has been reconciled.</p>
                  {checkout.invoice && (
                    <button
                      type="button"
                      disabled={workingId !== null}
                      onClick={() => checkout.invoice && void refreshPaymentStatus(checkout.invoice.id)}
                      className="mt-4 min-h-10 rounded-xl border border-rose-300 bg-white px-4 text-sm font-bold text-rose-950 disabled:opacity-50"
                    >
                      Refresh payment status
                    </button>
                  )}
                </div>
              )}

              {checkout.mode === 'paid' && (
                <div role="status" className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5">
                  <div className="flex items-center gap-3">
                    <CheckCircle2 className="shrink-0 text-emerald-700" size={28} />
                    <div>
                      <h3 className="font-black text-emerald-950">Payment verified</h3>
                      <p className="mt-1 text-sm text-emerald-900">Your receipt is saved in the invoice list. Subscription access updates automatically from the verified payment.</p>
                    </div>
                  </div>
                </div>
              )}

              {checkout.mode === 'bank_details' && checkout.invoice && (
                <div className="space-y-4">
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-5">
                    <div className="flex items-center gap-2">
                      <Building2 className="text-amber-800" size={20} />
                      <h3 className="font-black text-slate-950">Bank transfer instructions</h3>
                    </div>
                    <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                      <div><dt className="text-xs font-bold uppercase tracking-wide text-slate-500">Bank</dt><dd className="mt-1 font-bold text-slate-950">{data.merchantPlanCopy.bankTransfer.bankName}</dd></div>
                      <div><dt className="text-xs font-bold uppercase tracking-wide text-slate-500">Account name</dt><dd className="mt-1 font-bold text-slate-950">{data.merchantPlanCopy.bankTransfer.accountName}</dd></div>
                      <div><dt className="text-xs font-bold uppercase tracking-wide text-slate-500">Account number</dt><dd className="mt-1 font-bold text-slate-950">{data.merchantPlanCopy.bankTransfer.accountNumber}</dd></div>
                      {data.merchantPlanCopy.bankTransfer.branch && <div><dt className="text-xs font-bold uppercase tracking-wide text-slate-500">Branch</dt><dd className="mt-1 font-bold text-slate-950">{data.merchantPlanCopy.bankTransfer.branch}</dd></div>}
                    </dl>
                    <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3">
                      <p className="text-xs font-black uppercase tracking-wide text-amber-950">Use this invoice number as your transfer description</p>
                      <p className="mt-1 break-all font-mono text-lg font-black text-slate-950">{checkout.invoice.invoice_number}</p>
                    </div>
                    {data.merchantPlanCopy.bankTransfer.instructions && <p className="mt-3 whitespace-pre-wrap text-sm leading-5 text-slate-700">{data.merchantPlanCopy.bankTransfer.instructions}</p>}
                  </div>
                  <label className="block text-sm font-bold text-slate-800">
                    Bank transaction reference
                    <input
                      value={bankTransferReference}
                      onChange={event => setBankTransferReference(event.target.value)}
                      maxLength={100}
                      autoComplete="off"
                      placeholder="Reference from your bank receipt"
                      className="mt-2 h-12 w-full rounded-xl border border-slate-300 px-4 text-base font-semibold text-slate-950 outline-none transition focus:border-amber-500 focus:ring-2 focus:ring-amber-100"
                    />
                    <span className="mt-1 block text-xs font-normal text-slate-500">Report this after you have sent the transfer. OnlineBar will verify it against the bank statement.</span>
                  </label>
                  {checkout.error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-semibold text-rose-800">{checkout.error}</p>}
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-950">
                    Reporting a transfer does not mark the invoice paid or activate the plan. Access starts only after Finance confirms receipt.
                  </div>
                  <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-between">
                    <button type="button" onClick={() => setCheckout(current => current ? { ...current, mode: 'choose', method: null, error: '' } : current)} className="min-h-11 rounded-xl border border-slate-300 px-5 text-sm font-bold text-slate-700 hover:bg-slate-50">
                      Back to payment methods
                    </button>
                    <button
                      type="button"
                      disabled={workingId !== null || bankTransferReference.trim().length < 3}
                      onClick={() => void reportBankTransfer()}
                      className="inline-flex min-h-11 items-center justify-center rounded-xl bg-primary px-5 text-sm font-black text-slate-950 hover:bg-amber-500 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {workingId === checkout.invoice.id && <Loader2 size={16} className="mr-2 animate-spin" />}
                      I made this transfer
                    </button>
                  </div>
                </div>
              )}

              {checkout.mode === 'bank_submitted' && (
                <div role="status" className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
                  <div className="flex items-start gap-3">
                    <CheckCircle2 className="mt-0.5 shrink-0 text-amber-800" size={25} />
                    <div>
                      <h3 className="font-black text-slate-950">Reference recorded · awaiting verification</h3>
                      <p className="mt-1 text-sm leading-5 text-slate-700">Your invoice remains pending. OnlineBar will verify the reference against its bank statement before activating your plan.</p>
                      {checkout.invoice?.payment_reference && <p className="mt-2 text-sm font-bold text-slate-900">Reference: {checkout.invoice.payment_reference}</p>}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </section>
        </div>
      )}
    </main>
  );
}
