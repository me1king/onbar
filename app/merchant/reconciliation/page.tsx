'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { marketSupabase } from '@/lib/marketSupabaseClient';

type Location = { id: string; business_name: string; trading_name: string | null };
type PayoutDestination = {
  id: string;
  method: 'mpesa' | 'bank';
  payeeName: string;
  mpesaPhone?: string;
  bankName?: string;
  branchName?: string;
  accountNumber?: string;
  accountLastFour: string;
  status: 'pending_review' | 'verified' | 'rejected';
  submittedAt: string;
  reviewedAt: string | null;
  reviewNote: string | null;
};
type ReconciliationOrder = {
  orderId: number;
  deliveredAt: string;
  orderStatus: string;
  paymentMethod: string;
  orderTotalKsh: number | null;
  paymentState: 'verified' | 'verification_missing' | 'collection_unverified' | 'unconfirmed';
  paymentVerifiedAt: string | null;
  merchantItemValueKsh: number;
  merchantQuantity: number;
  traceState: 'recorded' | 'missing';
  refundState: 'unavailable' | 'not_recorded' | 'recorded';
  refundAmountKsh: number | null;
  feeState: 'unavailable' | 'not_recorded' | 'recorded';
  feeAmountKsh: number | null;
  payoutState: 'not_recorded';
};

const money = (amount: number) => new Intl.NumberFormat('en-KE', {
  style: 'currency',
  currency: 'KES',
  maximumFractionDigits: 2
}).format(amount);

const dateTime = (value: string) => new Intl.DateTimeFormat('en-KE', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Africa/Nairobi'
}).format(new Date(value));

function paymentLabel(state: ReconciliationOrder['paymentState']) {
  switch (state) {
    case 'verified': return 'Payment verified';
    case 'verification_missing': return 'Order marked paid; verification missing';
    case 'collection_unverified': return 'COD collection not verified';
    default: return 'Payment not confirmed';
  }
}

function RecordValue({ state, amount }: { state: string; amount: number | null }) {
  if (state === 'recorded' && amount !== null) return <strong>{money(amount)}</strong>;
  if (state === 'unavailable') return <span className="text-amber-800">Ledger unavailable — needs review</span>;
  return <span className="text-amber-800">Not recorded — needs review</span>;
}

export default function MerchantReconciliationPage() {
  const [token, setToken] = useState('');
  const [locations, setLocations] = useState<Location[]>([]);
  const [applicationId, setApplicationId] = useState('');
  const [orders, setOrders] = useState<ReconciliationOrder[]>([]);
  const [payoutDestination, setPayoutDestination] = useState<PayoutDestination | null>(null);
  const [payoutMethod, setPayoutMethod] = useState<'mpesa' | 'bank'>('mpesa');
  const [payeeName, setPayeeName] = useState('');
  const [mpesaPhone, setMpesaPhone] = useState('');
  const [bankName, setBankName] = useState('');
  const [branchName, setBranchName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [payoutLoading, setPayoutLoading] = useState(false);
  const [savingPayout, setSavingPayout] = useState(false);
  const [payoutError, setPayoutError] = useState('');
  const [payoutMessage, setPayoutMessage] = useState('');
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadOrders = useCallback(async (accessToken: string, id: string) => {
    setPayoutLoading(true);
    try {
      const response = await fetch(`/api/merchant/reconciliation?applicationId=${encodeURIComponent(id)}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: 'no-store'
      });
      const result = await response.json() as {
        locations?: Location[];
        orders?: ReconciliationOrder[];
        truncated?: boolean;
        error?: string;
      };
      if (!response.ok) throw new Error(result.error || 'Could not load reconciliation records.');
      setOrders(result.orders || []);
      setTruncated(result.truncated === true);
      if (result.locations) setLocations(result.locations);
      try {
        const payoutResponse = await fetch(`/api/merchant/payout-destination?applicationId=${encodeURIComponent(id)}`, {
          headers: { Authorization: `Bearer ${accessToken}` },
          cache: 'no-store'
        });
        const payoutResult = await payoutResponse.json() as {
          destination?: PayoutDestination | null;
          error?: string;
        };
        if (!payoutResponse.ok) throw new Error(payoutResult.error || 'Payout destination could not be loaded.');
        const destination = payoutResult.destination || null;
        setPayoutDestination(destination);
        setPayoutMethod(destination?.method || 'mpesa');
        setPayeeName(destination?.payeeName || '');
        setMpesaPhone(destination?.mpesaPhone || '');
        setBankName(destination?.bankName || '');
        setBranchName(destination?.branchName || '');
        setAccountNumber(destination?.accountNumber || '');
        setPayoutError('');
        setPayoutMessage('');
      } catch (payoutLoadError) {
        setPayoutDestination(null);
        setPayoutError(payoutLoadError instanceof Error ? payoutLoadError.message : 'Payout destination could not be loaded.');
      }
    } finally {
      setPayoutLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    async function initialize() {
      try {
        if (!marketSupabase) throw new Error('Merchant sign-in is not configured.');
        const { data: { session }, error: sessionError } = await marketSupabase.auth.getSession();
        if (sessionError) throw sessionError;
        if (!session?.access_token) throw new Error('Sign in with the verified email on your approved merchant application.');
        const response = await fetch('/api/merchant/reconciliation', {
          headers: { Authorization: `Bearer ${session.access_token}` },
          cache: 'no-store'
        });
        const result = await response.json() as { locations?: Location[]; error?: string };
        if (!response.ok) throw new Error(result.error || 'Could not load approved business locations.');
        const nextLocations = result.locations || [];
        if (!active) return;
        setToken(session.access_token);
        setLocations(nextLocations);
        const firstLocation = nextLocations[0];
        setApplicationId(firstLocation?.id || '');
        if (firstLocation) await loadOrders(session.access_token, firstLocation.id);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not load order reconciliation.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void initialize();
    return () => { active = false; };
  }, [loadOrders]);

  const verifiedPayments = useMemo(() => orders.filter(order => order.paymentState === 'verified').length, [orders]);
  const needsReview = useMemo(() => orders.filter(order =>
    order.paymentState !== 'verified'
    || order.traceState !== 'recorded'
    || order.refundState !== 'recorded'
    || order.feeState !== 'recorded'
    || order.payoutState === 'not_recorded'
  ).length, [orders]);

  async function changeLocation(id: string) {
    setApplicationId(id);
    setOrders([]);
    setPayoutDestination(null);
    setError('');
    setLoading(true);
    try {
      await loadOrders(token, id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load this location’s records.');
    } finally {
      setLoading(false);
    }
  }

  async function savePayoutDestination(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !applicationId) return;
    setSavingPayout(true);
    setPayoutError('');
    setPayoutMessage('');
    try {
      const response = await fetch('/api/merchant/payout-destination', {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          applicationId,
          method: payoutMethod,
          payeeName,
          ...(payoutMethod === 'mpesa'
            ? { mpesaPhone }
            : { bankName, branchName, accountNumber })
        })
      });
      const result = await response.json() as {
        destination?: PayoutDestination;
        message?: string;
        error?: string;
      };
      if (!response.ok || !result.destination) {
        throw new Error(result.error || 'Payout destination could not be saved.');
      }
      setPayoutDestination(result.destination);
      setPayoutMessage(result.message || 'Payout destination submitted for finance verification.');
    } catch (cause) {
      setPayoutError(cause instanceof Error ? cause.message : 'Payout destination could not be saved.');
    } finally {
      setSavingPayout(false);
    }
  }

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 text-slate-950 sm:px-8">
      <div className="mx-auto max-w-6xl space-y-7">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.2em] text-emerald-700">Merchant finance</p>
            <h1 className="mt-2 text-3xl font-black">Order-to-payout reconciliation</h1>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">
              Review delivered orders against recorded merchant item traces, payment verification, fees, refunds, and payout evidence.
              Missing records stay marked for review; order totals and item values are not payout amounts.
            </p>
          </div>
          <nav className="flex flex-wrap gap-2">
            <Link href="/merchant/network?section=payments" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold">Payments workspace</Link>
            <Link href="/merchant/insights" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold">Daily closeout</Link>
          </nav>
        </header>

        <aside className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
          <strong>No payout is initiated or confirmed here.</strong> Provider settlement data and a merchant payout ledger are not connected.
          A finance statement request is only a request for review, not a payout or confirmation of payment.
        </aside>

        {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}</p>}
        {locations.length > 0 && (
          <label className="grid max-w-xl gap-2 text-sm font-bold">
            Approved business location
            <select
              value={applicationId}
              onChange={event => void changeLocation(event.target.value)}
              className="h-11 rounded-lg border border-slate-300 bg-white px-3"
            >
              {locations.map(location => (
                <option key={location.id} value={location.id}>{location.trading_name || location.business_name}</option>
              ))}
            </select>
          </label>
        )}

        {!loading && applicationId && (
          <section id="payout-destination" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-black">Where should merchant payouts go?</h2>
                <p className="mt-1 max-w-3xl text-sm leading-6 text-slate-600">
                  Save the M-Pesa wallet or bank account for this approved location. Details are encrypted and visible only to this owner account and payout-authorized finance staff.
                </p>
              </div>
              {payoutDestination && (
                <span className={`rounded-full px-3 py-1 text-xs font-black ${
                  payoutDestination.status === 'verified'
                    ? 'bg-emerald-100 text-emerald-900'
                    : payoutDestination.status === 'rejected'
                      ? 'bg-rose-100 text-rose-900'
                      : 'bg-amber-100 text-amber-900'
                }`}>
                  {payoutDestination.status === 'verified'
                    ? 'Destination verified'
                    : payoutDestination.status === 'rejected'
                      ? 'Correction requested'
                      : 'Awaiting finance review'}
                </span>
              )}
            </div>
            <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-950">
              Saving details does not trigger a transfer or confirm earnings. Finance must independently verify the recipient before any manual settlement; automated payouts are not connected.
            </p>
            {payoutDestination?.reviewNote && (
              <p className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">
                Finance note: {payoutDestination.reviewNote}
              </p>
            )}
            {payoutError && <p role="alert" className="mt-3 text-sm font-semibold text-rose-700">{payoutError}</p>}
            {payoutMessage && <p role="status" className="mt-3 text-sm font-semibold text-emerald-800">{payoutMessage}</p>}
            {payoutLoading
              ? <p role="status" className="mt-4 text-sm text-slate-500">Loading saved payout details…</p>
              : (
                <form onSubmit={savePayoutDestination} className="mt-4 grid gap-4 sm:grid-cols-2">
                  <label className="grid gap-1 text-sm font-bold">
                    Payout method
                    <select
                      value={payoutMethod}
                      onChange={event => setPayoutMethod(event.target.value as 'mpesa' | 'bank')}
                      className="h-11 rounded-lg border border-slate-300 bg-white px-3"
                    >
                      <option value="mpesa">M-Pesa wallet</option>
                      <option value="bank">Bank transfer</option>
                    </select>
                  </label>
                  <label className="grid gap-1 text-sm font-bold">
                    Account holder / recipient name
                    <input
                      required
                      minLength={2}
                      maxLength={160}
                      value={payeeName}
                      onChange={event => setPayeeName(event.target.value)}
                      autoComplete="name"
                      className="h-11 rounded-lg border border-slate-300 px-3 font-normal"
                    />
                  </label>
                  {payoutMethod === 'mpesa' ? (
                    <label className="grid gap-1 text-sm font-bold sm:col-span-2">
                      M-Pesa wallet phone number
                      <input
                        required
                        type="tel"
                        inputMode="tel"
                        maxLength={20}
                        value={mpesaPhone}
                        onChange={event => setMpesaPhone(event.target.value)}
                        placeholder="07XX XXX XXX or +2547XX XXX XXX"
                        autoComplete="tel"
                        className="h-11 rounded-lg border border-slate-300 px-3 font-normal"
                      />
                    </label>
                  ) : (
                    <>
                      <label className="grid gap-1 text-sm font-bold">
                        Bank name
                        <input
                          required
                          minLength={2}
                          maxLength={120}
                          value={bankName}
                          onChange={event => setBankName(event.target.value)}
                          autoComplete="organization"
                          className="h-11 rounded-lg border border-slate-300 px-3 font-normal"
                        />
                      </label>
                      <label className="grid gap-1 text-sm font-bold">
                        Branch (optional)
                        <input
                          maxLength={120}
                          value={branchName}
                          onChange={event => setBranchName(event.target.value)}
                          className="h-11 rounded-lg border border-slate-300 px-3 font-normal"
                        />
                      </label>
                      <label className="grid gap-1 text-sm font-bold sm:col-span-2">
                        Bank account number
                        <input
                          required
                          minLength={5}
                          maxLength={40}
                          value={accountNumber}
                          onChange={event => setAccountNumber(event.target.value)}
                          autoComplete="off"
                          className="h-11 rounded-lg border border-slate-300 px-3 font-normal"
                        />
                      </label>
                    </>
                  )}
                  {payoutDestination && (
                    <p className="text-xs text-slate-500 sm:col-span-2">
                      Saved destination ends in {payoutDestination.accountLastFour}. Changing details sends them for verification again.
                    </p>
                  )}
                  <div className="sm:col-span-2">
                    <button
                      type="submit"
                      disabled={savingPayout || payoutLoading}
                      className="inline-flex min-h-11 items-center rounded-xl bg-emerald-800 px-5 text-sm font-black text-white disabled:opacity-50"
                    >
                      {savingPayout ? 'Saving securely…' : payoutDestination ? 'Update payout details' : 'Save payout details'}
                    </button>
                  </div>
                </form>
              )}
          </section>
        )}

        {loading ? <p role="status" className="rounded-2xl bg-white p-6 text-sm text-slate-500">Loading delivered order evidence…</p>
          : locations.length === 0 ? <section className="rounded-2xl bg-white p-8 text-slate-600">No approved business location is linked to this owner account.</section>
            : (
              <>
                <section className="grid gap-3 sm:grid-cols-3">
                  <div className="rounded-2xl border border-slate-200 bg-white p-5">
                    <span className="text-xs font-bold uppercase text-slate-500">Delivered orders</span>
                    <p className="mt-1 text-2xl font-black">{orders.length}</p>
                  </div>
                  <div className="rounded-2xl border border-slate-200 bg-white p-5">
                    <span className="text-xs font-bold uppercase text-slate-500">Verified payments</span>
                    <p className="mt-1 text-2xl font-black">{verifiedPayments}</p>
                  </div>
                  <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
                    <span className="text-xs font-bold uppercase text-amber-800">Needs review</span>
                    <p className="mt-1 text-2xl font-black text-amber-950">{needsReview}</p>
                  </div>
                </section>

                <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
                  <div className="border-b border-slate-100 px-5 py-4">
                    <h2 className="font-black">Delivered order evidence</h2>
                    <p className="mt-1 text-xs text-slate-500">Only orders with a delivered event for this merchant location are listed.</p>
                  </div>
                  {orders.length ? (
                    <div className="divide-y divide-slate-100">
                      {orders.map(order => (
                        <article key={order.orderId} className="space-y-4 p-5">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <h3 className="font-black">Order #{order.orderId}</h3>
                              <p className="mt-1 text-xs text-slate-500">Delivered {dateTime(order.deliveredAt)} · {order.orderStatus}</p>
                            </div>
                            <span className={`rounded-full px-3 py-1 text-xs font-bold ${order.paymentState === 'verified' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-900'}`}>
                              {paymentLabel(order.paymentState)}
                            </span>
                          </div>
                          <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
                            <div className="rounded-lg bg-slate-50 p-3">
                              <dt className="text-xs font-semibold text-slate-500">System order total</dt>
                              <dd className="mt-1 font-bold">{order.orderTotalKsh === null ? 'Amount not recorded' : money(order.orderTotalKsh)}</dd>
                              <dd className="text-xs text-slate-500">{order.paymentMethod}{order.paymentVerifiedAt ? ` · verified ${dateTime(order.paymentVerifiedAt)}` : ''}</dd>
                            </div>
                            <div className="rounded-lg bg-slate-50 p-3">
                              <dt className="text-xs font-semibold text-slate-500">Merchant-attributed items</dt>
                              <dd className="mt-1 font-bold">{money(order.merchantItemValueKsh)} · {order.merchantQuantity} units</dd>
                              <dd className={order.traceState === 'recorded' ? 'text-xs text-emerald-700' : 'text-xs text-amber-800'}>
                                {order.traceState === 'recorded' ? 'Item trace recorded' : 'No item trace — needs review'}
                              </dd>
                            </div>
                            <div className="rounded-lg bg-slate-50 p-3">
                              <dt className="text-xs font-semibold text-slate-500">Recorded fees</dt>
                              <dd className="mt-1"><RecordValue state={order.feeState} amount={order.feeAmountKsh} /></dd>
                            </div>
                            <div className="rounded-lg bg-slate-50 p-3">
                              <dt className="text-xs font-semibold text-slate-500">Recorded refunds</dt>
                              <dd className="mt-1"><RecordValue state={order.refundState} amount={order.refundAmountKsh} /></dd>
                              {order.refundState === 'recorded' && <dd className="mt-1 text-xs text-slate-500">Order-level refund; seller allocation is not recorded.</dd>}
                            </div>
                          </dl>
                          <p className="rounded-lg border border-amber-100 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900">
                            Payout: not recorded — needs review. No provider settlement or merchant payout evidence is available for this order.
                          </p>
                        </article>
                      ))}
                    </div>
                  ) : <p className="px-5 py-8 text-sm text-slate-500">No delivered order events are recorded for this location yet.</p>}
                </section>
                {truncated && <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Showing the latest 5,000 delivered events. Older records are not included in this view.</p>}
                <p className="text-xs leading-5 text-slate-500">
                  Recorded payment verification confirms the order payment only. Order-level refunds are not allocated to this merchant’s items.
                  Missing fees, refunds, or payout evidence are not treated as zero.
                </p>
              </>
            )}
      </div>
    </main>
  );
}
