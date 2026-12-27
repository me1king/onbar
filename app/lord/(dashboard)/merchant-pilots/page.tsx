'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, BadgeCheck, CalendarClock, CircleDollarSign, Loader2, RefreshCcw, Store } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  calculateMerchantMonthlyPrice,
  DEFAULT_MERCHANT_BILLING_COPY,
  getMerchantBillingPlan,
  getExpectedMerchantPilotReviews,
  MERCHANT_REVIEW_INTERVAL_DAYS,
  MERCHANT_TRIAL_DAYS,
  merchantBillingPlans,
  type MerchantBillingPlanId
} from '@/lib/merchantBilling';

type PilotStatus = 'offered' | 'approved' | 'rejected' | 'active' | 'completed' | 'cancelled';
type Plan = MerchantBillingPlanId;
type InvoiceStatus = 'pending' | 'paid' | 'waived' | 'void';

interface PilotMerchant {
  id: string;
  merchant_code: string | null;
  business_name: string;
  business_type: string;
  email: string;
  phone: string;
  county: string;
  town: string;
  status: string;
}

interface Enrollment {
  id: string;
  application_id: string;
  plan: Plan;
  monthly_fee_kes: number;
  onboarding_fee_kes: number;
  monthly_discount_percent: number;
  trial_days: number;
  offer_note: string | null;
  status: PilotStatus;
  merchant_accepted_at: string | null;
  activated_at: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  created_by: string;
  created_at: string;
}

interface PilotInvoice {
  id: string;
  invoice_number: string;
  enrollment_id: string;
  invoice_type: 'onboarding_fee' | 'subscription';
  amount_kes: number;
  due_date: string;
  period_start: string | null;
  period_end: string | null;
  status: InvoiceStatus;
  payment_reference: string | null;
  payment_method: 'mpesa' | 'bank' | 'cash' | 'other' | null;
  paid_at: string | null;
  recorded_by: string | null;
  note: string | null;
}

interface PilotEvent {
  id: number;
  enrollment_id: string;
  invoice_id: string | null;
  event_type: string;
  actor: string;
  details: Record<string, unknown>;
  created_at: string;
}

interface PilotWeeklyReview {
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

interface PilotData {
  enrollments: Enrollment[];
  invoices: PilotInvoice[];
  events: PilotEvent[];
  reviews: PilotWeeklyReview[];
  merchants: PilotMerchant[];
  planMonthlyPricesKes: Record<Plan, number>;
}

const statusLabels: Record<PilotStatus, string> = {
  offered: 'Offer sent · awaiting response',
  approved: 'Merchant accepted · ready to activate',
  rejected: 'Rejected',
  active: 'Active pilot',
  completed: 'Completed',
  cancelled: 'Cancelled'
};

const statusStyles: Record<PilotStatus, string> = {
  offered: 'bg-amber-100 text-amber-900',
  approved: 'bg-sky-100 text-sky-900',
  rejected: 'bg-rose-100 text-rose-900',
  active: 'bg-emerald-100 text-emerald-900',
  completed: 'bg-slate-100 text-slate-700',
  cancelled: 'bg-slate-100 text-slate-700'
};

function formatKes(amount: number) {
  return `KES ${Number(amount).toLocaleString('en-KE')}`;
}

function planLabel(plan: Plan) {
  return getMerchantBillingPlan(plan)?.name || plan;
}

function dateOnly(date: Date) {
  return date.toISOString().slice(0, 10);
}

function addDays(date: string, days: number) {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return dateOnly(value);
}

function addOneMonthMinusOneDay(date: string) {
  const value = new Date(`${date}T00:00:00.000Z`);
  const day = value.getUTCDate();
  value.setUTCDate(1);
  value.setUTCMonth(value.getUTCMonth() + 1);
  const lastDay = new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth() + 1, 0)).getUTCDate();
  value.setUTCDate(Math.min(day, lastDay));
  value.setUTCDate(value.getUTCDate() - 1);
  return dateOnly(value);
}

function paymentStatus(invoice: PilotInvoice) {
  if (invoice.status === 'pending' && invoice.due_date < dateOnly(new Date())) return 'Overdue';
  return invoice.status.charAt(0).toUpperCase() + invoice.status.slice(1);
}

function eventSummary(event: PilotEvent) {
  const details = event.details || {};
  const parts: string[] = [];
  if (typeof details.invoice_number === 'string') parts.push(details.invoice_number);
  if (typeof details.amount_kes === 'number') parts.push(formatKes(details.amount_kes));
  if (typeof details.payment_reference === 'string') parts.push(`Reference ${details.payment_reference}`);
  if (typeof details.previous_status === 'string') parts.push(`${details.previous_status.replaceAll('_', ' ')} → ${event.event_type.replaceAll('_', ' ')}`);
  if (typeof details.note === 'string') parts.push(details.note);
  if (typeof details.reason === 'string') parts.push(`Reason: ${details.reason}`);
  return parts.join(' · ');
}

export default function MerchantPilotsPage() {
  const [data, setData] = useState<PilotData>({
    enrollments: [],
    invoices: [],
    events: [],
    reviews: [],
    merchants: [],
    planMonthlyPricesKes: DEFAULT_MERCHANT_BILLING_COPY.planMonthlyPricesKes
  });
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [applicationId, setApplicationId] = useState('');
  const [plan, setPlan] = useState<Plan>('starter');
  const [monthlyFeeKes, setMonthlyFeeKes] = useState<number | null>(null);
  const [onboardingFeeKes, setOnboardingFeeKes] = useState(0);
  const [discountPercent, setDiscountPercent] = useState(0);
  const [offerNote, setOfferNote] = useState('');
  const [reviewNote, setReviewNote] = useState('');
  const [paymentReferences, setPaymentReferences] = useState<Record<string, string>>({});
  const [paymentMethods, setPaymentMethods] = useState<Record<string, PilotInvoice['payment_method']>>({});
  const [invoicePeriods, setInvoicePeriods] = useState<Record<string, { dueDate: string; start: string; end: string }>>({});

  const refresh = useCallback(async () => {
    setError(null);
    try {
      const response = await fetch('/api/admin/merchant-pilots', { cache: 'no-store' });
      const result = await response.json() as Partial<PilotData> & { error?: string };
      if (!response.ok) throw new Error(result.error || 'Pilot records could not be loaded.');
      setData({
        enrollments: result.enrollments || [],
        invoices: result.invoices || [],
        events: result.events || [],
        reviews: result.reviews || [],
        merchants: result.merchants || [],
        planMonthlyPricesKes: result.planMonthlyPricesKes || DEFAULT_MERCHANT_BILLING_COPY.planMonthlyPricesKes
      });
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Pilot records could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const merchantById = useMemo(
    () => new Map(data.merchants.map(merchant => [merchant.id, merchant])),
    [data.merchants]
  );
  const openApplicationIds = useMemo(
    () => new Set(data.enrollments.filter(item => ['offered', 'approved', 'active'].includes(item.status)).map(item => item.application_id)),
    [data.enrollments]
  );
  const availableMerchants = useMemo(
    () => data.merchants.filter(merchant => merchant.status === 'approved' && !openApplicationIds.has(merchant.id)),
    [data.merchants, openApplicationIds]
  );
  const pendingInvoices = data.invoices.filter(invoice => invoice.status === 'pending');
  const activeCount = data.enrollments.filter(item => item.status === 'active').length;
  const awaitingCount = data.enrollments.filter(item => item.status === 'offered').length;
  const overdueCount = pendingInvoices.filter(invoice => invoice.due_date < dateOnly(new Date())).length;

  const postAction = async (id: string, body: Record<string, unknown>, success: string) => {
    setWorking(id);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch('/api/admin/merchant-pilots', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Pilot management action could not be saved.');
      setMessage(success);
      await refresh();
      return true;
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : 'Pilot management action could not be saved.');
      return false;
    } finally {
      setWorking(null);
    }
  };

  const createOffer = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!applicationId) {
      setError('Choose an approved merchant before creating an offer.');
      return;
    }
    const saved = await postAction('create-offer', {
      action: 'create_offer',
      applicationId,
      plan,
      monthlyFeeKes: monthlyFeeKes ?? data.planMonthlyPricesKes[plan],
      onboardingFeeKes,
      monthlyDiscountPercent: discountPercent,
      trialDays: MERCHANT_TRIAL_DAYS,
      note: offerNote
    }, 'Pilot offer created. Contact the merchant and share these terms; no message or payment prompt is sent automatically.');
    if (saved) {
      setApplicationId('');
      setOfferNote('');
    }
  };

  const decide = async (enrollment: Enrollment, action: 'activate' | 'complete' | 'cancel') => {
    if (action === 'activate' && !window.confirm('Start this merchant’s pilot now? This records the agreed trial start date.')) return;
    if (action === 'complete' && !window.confirm('Complete this pilot and void any unpaid invoices?')) return;
    if (action === 'cancel' && !window.confirm(enrollment.status === 'offered'
      ? 'Withdraw this offer? The merchant will not be able to accept it.'
      : 'Cancel this pilot and void any unpaid invoices?')) return;
    if (action === 'cancel' && reviewNote.trim().length < 5) {
      setError('Add a reason of at least five characters before cancelling.');
      return;
    }
    const resultLabel: Record<typeof action, string> = {
      activate: 'activated',
      complete: 'completed',
      cancel: enrollment.status === 'offered' ? 'offer withdrawn' : 'cancelled'
    };
    const saved = await postAction(enrollment.id, {
      action,
      enrollmentId: enrollment.id,
      note: reviewNote
    }, `Pilot ${resultLabel[action]}.`);
    if (saved) setReviewNote('');
  };

  const createInvoice = async (enrollment: Enrollment) => {
    const period = invoicePeriods[enrollment.id] || getDefaultInvoicePeriod(enrollment, data.invoices);
    await postAction(`invoice-${enrollment.id}`, {
      action: 'create_invoice',
      enrollmentId: enrollment.id,
      dueDate: period.dueDate,
      periodStart: period.start,
      periodEnd: period.end
    }, 'Subscription invoice created.');
  };

  const updateInvoice = async (invoice: PilotInvoice, action: 'mark_paid' | 'waive' | 'void') => {
    let note = '';
    if (action === 'waive' || action === 'void') {
      const prompt = action === 'waive' ? 'Why is this invoice being waived?' : 'Why is this invoice being voided?';
      note = window.prompt(prompt, '')?.trim() || '';
      if (note.length < 5) {
        setError('Enter a reason of at least five characters.');
        return;
      }
    }
    const reference = paymentReferences[invoice.id]?.trim() || '';
    if (action === 'mark_paid' && reference.length < 3) {
      setError('Enter a verified payment reference before marking this invoice paid.');
      return;
    }
    const saved = await postAction(invoice.id, {
      action,
      invoiceId: invoice.id,
      reference: action === 'mark_paid' ? reference : undefined,
      method: action === 'mark_paid' ? paymentMethods[invoice.id] || 'mpesa' : undefined,
      note
    }, action === 'mark_paid' ? 'Payment recorded.' : `Invoice ${action === 'waive' ? 'waived' : 'voided'}.`);
    if (saved && action === 'mark_paid') {
      setPaymentReferences(current => ({ ...current, [invoice.id]: '' }));
    }
  };

  const sortedEnrollments = [...data.enrollments].sort((left, right) => {
    const priority: Record<PilotStatus, number> = { offered: 0, approved: 1, active: 2, rejected: 3, completed: 4, cancelled: 5 };
    return priority[left.status] - priority[right.status] || right.created_at.localeCompare(left.created_at);
  });

  return (
    <main className="mx-auto max-w-7xl space-y-6 p-4 sm:p-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link href="/lord/merchants" className="mb-3 inline-flex items-center gap-2 text-sm font-bold text-slate-500 hover:text-primary">
            <ArrowLeft size={16} /> Merchant onboarding
          </Link>
          <h1 className="text-2xl font-black text-slate-950 sm:text-3xl">Merchant pilot & billing controls</h1>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">
            Offer an approved merchant a {MERCHANT_TRIAL_DAYS}-day free pilot in exchange for weekly feedback, then track the agreed pricing and invoices.
          </p>
        </div>
        <Button type="button" variant="outline" onClick={() => void refresh()} disabled={loading || working !== null} className="rounded-xl">
          <RefreshCcw size={15} className="mr-2" /> Refresh
        </Button>
      </header>

      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
        <strong>Important:</strong> The existing Merchant Onboarding page still handles business verification approval/rejection. This page manages pilot offers after verification, including weekly feedback progress.
        Offers are not emailed, payments are not collected automatically, and invoice payments must be checked against your M-Pesa/bank records before marking paid.
        Pilot status here does not yet turn merchant product access on/off.
      </div>

      {error && <div role="alert" className="rounded-xl bg-rose-50 p-4 text-sm font-semibold text-rose-800">{error}</div>}
      {message && <div role="status" className="rounded-xl bg-emerald-50 p-4 text-sm font-semibold text-emerald-800">{message}</div>}

      <section className="grid gap-3 sm:grid-cols-4">
        {[
          { label: 'Offers awaiting response', value: awaitingCount, Icon: CalendarClock },
          { label: 'Active pilots', value: activeCount, Icon: Store },
          { label: 'Weekly reviews received', value: data.reviews.length, Icon: BadgeCheck },
          { label: 'Unpaid / overdue invoices', value: `${pendingInvoices.length} / ${overdueCount}`, Icon: CircleDollarSign }
        ].map(({ label, value, Icon }) => (
          <Card key={label} className="rounded-2xl border-0 p-4 shadow-sm">
            <p className="flex items-center gap-2 text-xs font-black uppercase tracking-wide text-slate-500"><Icon size={15} />{label}</p>
            <p className="mt-2 text-3xl font-black text-slate-950">{value}</p>
          </Card>
        ))}
      </section>

      <Card className="rounded-2xl border-0 p-5 shadow-sm sm:p-6">
        <div className="mb-5">
          <h2 className="flex items-center gap-2 text-lg font-black text-slate-900"><Store size={18} /> Create a pilot offer</h2>
          <p className="mt-1 text-sm text-slate-500">The {MERCHANT_TRIAL_DAYS}-day free pilot is offered in exchange for one review every {MERCHANT_REVIEW_INTERVAL_DAYS} days ({getExpectedMerchantPilotReviews(MERCHANT_TRIAL_DAYS)} reviews total). The offer must be shared with the merchant; it is not sent automatically.</p>
        </div>
        <form onSubmit={createOffer} className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <label className="text-xs font-bold text-slate-600 md:col-span-2 xl:col-span-2">
            Approved merchant
            <select required value={applicationId} onChange={event => setApplicationId(event.target.value)} className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900">
              <option value="">Choose a merchant</option>
              {availableMerchants.map(merchant => (
                <option key={merchant.id} value={merchant.id}>{merchant.business_name} · {merchant.town}, {merchant.county}</option>
              ))}
            </select>
          </label>
          <label className="text-xs font-bold text-slate-600">
            Plan
            <select value={plan} onChange={event => {
              const nextPlan = event.target.value as Plan;
              setPlan(nextPlan);
              setMonthlyFeeKes(null);
            }} className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900">
              {merchantBillingPlans.map(item => <option key={item.id} value={item.id}>{item.name} · {item.locationAllowance}</option>)}
            </select>
            <span className="mt-2 block font-normal leading-5 text-slate-500">
              {getMerchantBillingPlan(plan)?.benefits.join(' · ')}
            </span>
          </label>
          <label className="text-xs font-bold text-slate-600">
            Monthly price (KES)
            <input required type="number" min="0" max="10000000" step="1" value={monthlyFeeKes ?? data.planMonthlyPricesKes[plan]} onChange={event => setMonthlyFeeKes(event.target.value === '' ? 0 : Number(event.target.value))} className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 px-3 text-sm text-slate-900" />
          </label>
          <label className="text-xs font-bold text-slate-600">
            Onboarding fee (KES)
            <input required type="number" min="0" max="10000000" step="1" value={onboardingFeeKes} onChange={event => setOnboardingFeeKes(Number(event.target.value))} className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 px-3 text-sm text-slate-900" />
          </label>
          <label className="text-xs font-bold text-slate-600">
            Monthly discount (%)
            <input required type="number" min="0" max="100" step="1" value={discountPercent} onChange={event => setDiscountPercent(Number(event.target.value))} className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 px-3 text-sm text-slate-900" />
          </label>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-bold text-emerald-900">
            Free trial <span className="mt-1 block text-base font-black">{MERCHANT_TRIAL_DAYS} days</span>
          </div>
          <p className="rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-600 md:col-span-2 xl:col-span-4">
            Set a custom monthly price and onboarding fee for this merchant. The accepted written offer is authoritative; Growth and Multi-location tools are available only during an active trial or a paid billing period.
          </p>
          <label className="text-xs font-bold text-slate-600 md:col-span-2 xl:col-span-2">
            Internal offer note (optional)
            <input maxLength={1000} value={offerNote} onChange={event => setOfferNote(event.target.value)} placeholder="Pilot cohort, special terms, or follow-up date" className="mt-1.5 h-11 w-full rounded-xl border border-slate-200 px-3 text-sm text-slate-900" />
          </label>
          <div className="flex items-end md:col-span-2 xl:col-span-4">
            <Button disabled={working !== null || availableMerchants.length === 0} className="h-11 w-full rounded-xl sm:w-auto">
              {working === 'create-offer' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <BadgeCheck size={16} className="mr-2" />}
              Create offer
            </Button>
            {availableMerchants.length === 0 && <p className="ml-3 text-xs text-slate-500">No eligible approved merchants are available.</p>}
          </div>
        </form>
      </Card>

      <section className="space-y-4">
        <div className="flex items-end justify-between gap-3">
          <div>
            <h2 className="text-xl font-black text-slate-900">Pilot offers and accounts</h2>
            <p className="mt-1 text-sm text-slate-500">Merchants accept or decline offers from their billing page; admins activate accepted pilots and can review weekly feedback here.</p>
          </div>
          {loading && <Loader2 className="animate-spin text-primary" size={20} />}
        </div>
        {!loading && sortedEnrollments.length === 0 && (
          <Card className="rounded-2xl border-0 p-8 text-center text-sm text-slate-500 shadow-sm">No pilot offers yet. Select an approved merchant above to create the first offer.</Card>
        )}
        {sortedEnrollments.map(enrollment => {
          const merchant = merchantById.get(enrollment.application_id);
          const invoices = data.invoices.filter(invoice => invoice.enrollment_id === enrollment.id);
          const events = data.events.filter(event => event.enrollment_id === enrollment.id);
          const reviews = data.reviews.filter(review => review.enrollment_id === enrollment.id);
          const expectedReviews = getExpectedMerchantPilotReviews(enrollment.trial_days);
          const dueReviewCount = enrollment.status === 'active' && enrollment.activated_at
            ? Math.max(0, Math.min(expectedReviews, Math.floor(
              (Date.now() - new Date(enrollment.activated_at).getTime())
                / (MERCHANT_REVIEW_INTERVAL_DAYS * 24 * 60 * 60 * 1000)
            )))
            : 0;
          const period = invoicePeriods[enrollment.id] || getDefaultInvoicePeriod(enrollment, data.invoices);
          return (
            <Card key={enrollment.id} className="rounded-2xl border-0 p-5 shadow-sm sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-lg font-black text-slate-950">{merchant?.business_name || 'Merchant record unavailable'}</h3>
                    <span className={`rounded-full px-3 py-1 text-[10px] font-black uppercase ${statusStyles[enrollment.status]}`}>{statusLabels[enrollment.status]}</span>
                  </div>
                  {merchant && <p className="mt-1 text-sm text-slate-500">{merchant.business_type.replaceAll('_', ' ')} · {merchant.town}, {merchant.county} · {merchant.email} · {merchant.phone}</p>}
                  <p className="mt-3 text-sm font-semibold text-slate-800">
                    {planLabel(enrollment.plan)} · {formatKes(enrollment.monthly_fee_kes)}/month
                    {enrollment.monthly_discount_percent > 0 && ` · ${enrollment.monthly_discount_percent}% off`}
                    {' · '}{enrollment.trial_days} trial days · {enrollment.onboarding_fee_kes === 0 ? 'No setup fee' : `${formatKes(enrollment.onboarding_fee_kes)} setup fee`}
                  </p>
                  {enrollment.offer_note && <p className="mt-2 text-xs text-slate-500">Offer note: {enrollment.offer_note}</p>}
                  <p className="mt-2 text-[11px] text-slate-400">Created {new Date(enrollment.created_at).toLocaleString()} by {enrollment.created_by}</p>
                  {enrollment.review_note && <p className="mt-2 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">Decision note: {enrollment.review_note}</p>}
                </div>

                <div className="flex min-w-[260px] flex-col gap-2">
                  {(enrollment.status === 'offered' || enrollment.status === 'approved' || enrollment.status === 'active') && (
                    <label className="text-[11px] font-bold text-slate-500">
                      Decision note (required to cancel)
                      <input value={reviewNote} onChange={event => setReviewNote(event.target.value)} maxLength={1000} className="mt-1 h-9 w-full rounded-lg border border-slate-200 px-2 text-xs text-slate-900" />
                    </label>
                  )}
                  {enrollment.status === 'offered' && (
                    <div className="flex gap-2">
                      <p className="flex-1 self-center text-xs text-slate-500">Waiting for the merchant to accept or decline in their billing page.</p>
                      <Button disabled={working !== null} variant="outline" onClick={() => void decide(enrollment, 'cancel')} className="h-9 rounded-lg text-xs text-rose-700">Withdraw offer</Button>
                    </div>
                  )}
                  {enrollment.status === 'approved' && (
                    <Button disabled={working !== null} onClick={() => void decide(enrollment, 'activate')} className="h-9 rounded-lg text-xs">Activate pilot</Button>
                  )}
                  {enrollment.status === 'active' && (
                    <div className="flex gap-2">
                      <Button disabled={working !== null} variant="outline" onClick={() => void decide(enrollment, 'complete')} className="h-9 flex-1 rounded-lg text-xs">Complete pilot</Button>
                      <Button disabled={working !== null} variant="outline" onClick={() => void decide(enrollment, 'cancel')} className="h-9 rounded-lg text-xs text-rose-700">Cancel</Button>
                    </div>
                  )}
                  {enrollment.status === 'approved' && (
                    <Button disabled={working !== null} variant="outline" onClick={() => void decide(enrollment, 'cancel')} className="h-9 rounded-lg text-xs text-rose-700">Cancel accepted offer</Button>
                  )}
                </div>
              </div>

              {(enrollment.status === 'active' || reviews.length > 0) && (
                <section className="mt-5 rounded-xl border border-sky-200 bg-sky-50 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-sm font-black text-sky-950">Weekly merchant feedback</h4>
                    <span className="rounded-full bg-white px-3 py-1 text-xs font-black text-sky-900">
                      {reviews.length} / {expectedReviews} submitted
                      {enrollment.status === 'active' ? ` · ${Math.max(0, dueReviewCount - reviews.length)} due` : ''}
                    </span>
                  </div>
                  {reviews.length === 0 && <p className="mt-2 text-xs text-sky-900">No weekly feedback received yet.</p>}
                  <div className="mt-3 space-y-3">
                    {reviews.map(review => (
                      <article key={review.id} className="rounded-lg border border-sky-100 bg-white p-3 text-xs leading-5 text-slate-700">
                        <p className="font-black text-slate-900">
                          Week {review.review_week} · Experience {review.overall_rating}/5 · {new Date(review.submitted_at).toLocaleString('en-KE')} · {review.submitted_by}
                        </p>
                        <p className="mt-2"><strong>Worked well:</strong> {review.worked_well}</p>
                        <p className="mt-1"><strong>Needs fixing or changing:</strong> {review.needs_fixing}</p>
                        <p className="mt-1"><strong>Would add:</strong> {review.would_add}</p>
                        <p className="mt-1"><strong>Would remove:</strong> {review.would_remove}</p>
                      </article>
                    ))}
                  </div>
                </section>
              )}

              {enrollment.status === 'active' && (
                <div className="mt-5 rounded-xl border border-slate-100 bg-slate-50 p-4">
                  <h4 className="text-sm font-black text-slate-800">Create monthly invoice</h4>
                  <div className="mt-3 grid gap-2 sm:grid-cols-4">
                    <label className="text-[11px] font-bold text-slate-500">Due date<input type="date" value={period.dueDate} onChange={event => setInvoicePeriods(current => ({ ...current, [enrollment.id]: { ...period, dueDate: event.target.value } }))} className="mt-1 block h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs" /></label>
                    <label className="text-[11px] font-bold text-slate-500">Period starts<input type="date" value={period.start} onChange={event => setInvoicePeriods(current => ({ ...current, [enrollment.id]: { ...period, start: event.target.value } }))} className="mt-1 block h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs" /></label>
                    <label className="text-[11px] font-bold text-slate-500">Period ends<input type="date" value={period.end} onChange={event => setInvoicePeriods(current => ({ ...current, [enrollment.id]: { ...period, end: event.target.value } }))} className="mt-1 block h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs" /></label>
                    <Button type="button" disabled={working !== null || enrollment.monthly_fee_kes === 0 || enrollment.monthly_discount_percent === 100} onClick={() => void createInvoice(enrollment)} className="h-9 self-end rounded-lg text-xs">
                      {working === `invoice-${enrollment.id}` && <Loader2 size={14} className="mr-2 animate-spin" />}
                      Create {formatKes(calculateMerchantMonthlyPrice(enrollment.monthly_fee_kes, enrollment.monthly_discount_percent))} invoice
                    </Button>
                  </div>
                  {(enrollment.monthly_fee_kes === 0 || enrollment.monthly_discount_percent === 100) && <p className="mt-2 text-xs text-slate-500">This agreed plan has no monthly charge, so invoice creation is disabled.</p>}
                </div>
              )}

              <div className="mt-5 border-t border-slate-100 pt-4">
                <h4 className="mb-3 text-sm font-black text-slate-800">Invoices and payment records</h4>
                {invoices.length === 0 && <p className="text-xs text-slate-500">No invoices yet. The onboarding invoice is created after the merchant accepts an offer when an onboarding fee is set.</p>}
                <div className="space-y-3">
                  {invoices.map(invoice => (
                    <div key={invoice.id} className="rounded-xl border border-slate-100 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-sm font-bold text-slate-800">{invoice.invoice_number} · {invoice.invoice_type === 'onboarding_fee' ? 'Onboarding' : 'Subscription'} · {formatKes(invoice.amount_kes)}</p>
                          <p className="mt-1 text-xs text-slate-500">
                            Due {invoice.due_date}{invoice.period_start && invoice.period_end ? ` · ${invoice.period_start} to ${invoice.period_end}` : ''}
                            {' · '}<span className={invoice.status === 'pending' && invoice.due_date < dateOnly(new Date()) ? 'font-black text-rose-700' : 'font-semibold'}>{paymentStatus(invoice)}</span>
                            {invoice.payment_reference ? ` · ${invoice.payment_method?.toUpperCase()} ${invoice.payment_reference}` : ''}
                          </p>
                          {invoice.status === 'pending' && invoice.payment_method === 'bank' && invoice.payment_reference && (
                            <span className="mt-2 inline-flex rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-[10px] font-black uppercase tracking-wide text-amber-950">
                              Customer reported · unverified
                            </span>
                          )}
                          {invoice.note && <p className="mt-1 text-[11px] text-slate-500">{invoice.note}</p>}
                        </div>
                        {invoice.status === 'pending' && (
                          <div className="flex flex-wrap items-center gap-2">
                            <input value={paymentReferences[invoice.id] || ''} onChange={event => setPaymentReferences(current => ({ ...current, [invoice.id]: event.target.value }))} placeholder="Verified receipt / reference" maxLength={100} className="h-9 w-44 rounded-lg border border-slate-200 px-2 text-xs" />
                            <select value={paymentMethods[invoice.id] || invoice.payment_method || 'mpesa'} onChange={event => setPaymentMethods(current => ({ ...current, [invoice.id]: event.target.value as PilotInvoice['payment_method'] }))} className="h-9 rounded-lg border border-slate-200 bg-white px-2 text-xs">
                              <option value="mpesa">M-Pesa</option><option value="bank">Bank</option><option value="cash">Cash</option><option value="other">Other</option>
                            </select>
                            <Button type="button" disabled={working !== null} onClick={() => void updateInvoice(invoice, 'mark_paid')} className="h-9 rounded-lg px-3 text-xs">Mark paid</Button>
                            <Button type="button" disabled={working !== null} variant="outline" onClick={() => void updateInvoice(invoice, 'waive')} className="h-9 rounded-lg px-3 text-xs">Waive</Button>
                            <Button type="button" disabled={working !== null} variant="outline" onClick={() => void updateInvoice(invoice, 'void')} className="h-9 rounded-lg px-3 text-xs text-rose-700">Void</Button>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <details className="mt-4 border-t border-slate-100 pt-4">
                <summary className="cursor-pointer text-xs font-black text-slate-600">Audit history ({events.length})</summary>
                <ol className="mt-3 space-y-2">
                  {events.map(event => (
                    <li key={event.id} className="rounded-lg bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                      <span className="font-bold text-slate-800">{event.event_type.replaceAll('_', ' ')}</span>
                      {' · '}{new Date(event.created_at).toLocaleString()}
                      {' · by '}{event.actor}
                      {eventSummary(event) && <p className="mt-1 break-words">{eventSummary(event)}</p>}
                    </li>
                  ))}
                  {events.length === 0 && <li className="text-xs text-slate-500">No audit events recorded.</li>}
                </ol>
              </details>
            </Card>
          );
        })}
      </section>
    </main>
  );
}

function getDefaultInvoicePeriod(enrollment: Enrollment, invoices: PilotInvoice[]) {
  const today = dateOnly(new Date());
  const trialEnd = enrollment.activated_at
    ? addDays(dateOnly(new Date(enrollment.activated_at)), enrollment.trial_days)
    : today;
  const previousPeriod = invoices
    .filter(invoice => invoice.enrollment_id === enrollment.id && invoice.invoice_type === 'subscription' && invoice.status !== 'void' && invoice.period_end)
    .sort((left, right) => (right.period_end || '').localeCompare(left.period_end || ''))[0]?.period_end;
  const start = previousPeriod ? addDays(previousPeriod, 1) : trialEnd > today ? trialEnd : today;
  const end = addOneMonthMinusOneDay(start);
  return { dueDate: start, start, end };
}
