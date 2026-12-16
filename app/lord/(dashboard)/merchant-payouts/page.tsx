'use client';

import { useCallback, useEffect, useMemo, useState, type Dispatch, type FormEvent, type SetStateAction } from 'react';
import Link from 'next/link';
import { AlertTriangle, ArrowLeft, CheckCircle2, Clock3, RefreshCw, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { calculateMerchantSettlement } from '@/lib/merchantSettlement.mjs';

type Destination = {
  method: 'mpesa' | 'bank';
  accountLastFour: string;
  status: 'pending_review' | 'verified' | 'rejected';
};

type StatementRequest = {
  id: number;
  applicationId: string;
  businessName: string;
  orderIds: number[];
  recordedItemValueKsh: number;
  requestedAt: string;
  destination: Destination | null;
};

type SettlementAttempt = {
  id: string;
  attempt_number: number;
  provider: 'manual';
  status: 'processing' | 'paid' | 'failed';
  started_by: string;
  started_at: string;
  completed_by: string | null;
  completed_at: string | null;
  external_reference: string | null;
  failure_reason: string | null;
};

type SettlementBatch = {
  id: string;
  application_id: string;
  statement_request_id: number;
  destination_last_four: string;
  gross_sales_ksh: number;
  commission_ksh: number;
  allocated_refunds_ksh: number;
  allocated_gateway_fees_ksh: number;
  adjustment_ksh: number;
  net_amount_ksh: number;
  basis_note: string;
  status: 'pending_review' | 'approved' | 'processing' | 'paid' | 'failed' | 'rejected';
  created_by: string;
  created_at: string;
  approved_by: string | null;
  approved_at: string | null;
  review_note: string | null;
  paid_by: string | null;
  paid_at: string | null;
  payment_reference: string | null;
  application: { id: string; business_name: string; trading_name: string | null } | null;
  destination: Destination | null;
  orders: Array<{ orderId: number; grossSalesKsh: number }>;
  attempts: SettlementAttempt[];
};

type QueueResponse = {
  batches: SettlementBatch[];
  requests: StatementRequest[];
  error?: string;
};

const money = (value: number) => new Intl.NumberFormat('en-KE', {
  style: 'currency',
  currency: 'KES',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
}).format(value);

const dateTime = (value: string) => new Intl.DateTimeFormat('en-KE', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Africa/Nairobi'
}).format(new Date(value));

function ageHours(value: string) {
  return Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 3_600_000));
}

function statusStyle(status: SettlementBatch['status']) {
  if (status === 'paid') return 'bg-emerald-100 text-emerald-900';
  if (status === 'failed' || status === 'rejected') return 'bg-rose-100 text-rose-900';
  if (status === 'processing') return 'bg-sky-100 text-sky-900';
  if (status === 'pending_review') return 'bg-amber-100 text-amber-950';
  return 'bg-violet-100 text-violet-900';
}

export default function MerchantPayoutsPage() {
  const [batches, setBatches] = useState<SettlementBatch[]>([]);
  const [requests, setRequests] = useState<StatementRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [workingId, setWorkingId] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [selectedRequest, setSelectedRequest] = useState<StatementRequest | null>(null);
  const [commission, setCommission] = useState('0');
  const [refunds, setRefunds] = useState('0');
  const [fees, setFees] = useState('0');
  const [adjustment, setAdjustment] = useState('0');
  const [basisNote, setBasisNote] = useState('');

  const loadQueue = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch('/api/admin/merchant-settlements', { cache: 'no-store' });
      const result = await response.json() as QueueResponse;
      if (!response.ok) throw new Error(result.error || 'Merchant payout queue could not be loaded.');
      setBatches(result.batches || []);
      setRequests(result.requests || []);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Merchant payout queue could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadQueue();
    const interval = window.setInterval(() => void loadQueue(), 60_000);
    const refresh = () => void loadQueue();
    window.addEventListener('focus', refresh);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', refresh);
    };
  }, [loadQueue]);

  const totals = useMemo(() => ({
    review: batches.filter(batch => batch.status === 'pending_review').reduce((total, batch) => total + Number(batch.net_amount_ksh), 0),
    approved: batches.filter(batch => ['approved', 'processing'].includes(batch.status)).reduce((total, batch) => total + Number(batch.net_amount_ksh), 0),
    paid: batches.filter(batch => batch.status === 'paid').reduce((total, batch) => total + Number(batch.net_amount_ksh), 0),
    overdue: batches.filter(batch => batch.status === 'pending_review' && ageHours(batch.created_at) >= 24).length
  }), [batches]);

  const preview = selectedRequest && calculateMerchantSettlement({
    grossSalesKsh: selectedRequest.recordedItemValueKsh,
    commissionKsh: Number(commission),
    allocatedRefundsKsh: Number(refunds),
    allocatedGatewayFeesKsh: Number(fees),
    adjustmentKsh: Number(adjustment)
  });

  async function sendAction(payload: Record<string, unknown>, id: string) {
    setWorkingId(id);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/admin/merchant-settlements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const result = await response.json() as { settlement?: SettlementBatch; error?: string };
      if (!response.ok) throw new Error(result.error || 'Settlement action could not be saved.');
      setMessage('Settlement activity saved and recorded in the audit history.');
      await loadQueue();
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Settlement action could not be saved.');
      return false;
    } finally {
      setWorkingId('');
    }
  }

  async function createSettlement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedRequest || !preview?.ok || basisNote.trim().length < 5) return;
    const created = await sendAction({
      action: 'create',
      applicationId: selectedRequest.applicationId,
      statementRequestId: selectedRequest.id,
      orderIds: selectedRequest.orderIds,
      commissionKsh: Number(commission),
      allocatedRefundsKsh: Number(refunds),
      allocatedGatewayFeesKsh: Number(fees),
      adjustmentKsh: Number(adjustment),
      basisNote: basisNote.trim()
    }, `create:${selectedRequest.id}`);
    if (created) {
      setSelectedRequest(null);
      setCommission('0');
      setRefunds('0');
      setFees('0');
      setAdjustment('0');
      setBasisNote('');
    }
  }

  async function review(batch: SettlementBatch, decision: 'approved' | 'rejected') {
    const note = window.prompt(
      decision === 'approved'
        ? 'Confirm the sales, deductions, payout terms, and destination. Add a short review note:'
        : 'Explain why this settlement was rejected (at least 5 characters):',
      ''
    );
    if (note === null || note.trim().length < 5) return;
    await sendAction({ action: 'review', batchId: batch.id, decision, note }, batch.id);
  }

  async function startAttempt(batch: SettlementBatch) {
    if (!window.confirm(`This will NOT send money. Start the manual payout record for ${money(Number(batch.net_amount_ksh))}? Only proceed when an authorized operator is ready to make the external transfer.`)) return;
    await sendAction({ action: 'start_attempt', batchId: batch.id }, batch.id);
  }

  async function completeAttempt(batch: SettlementBatch, result: 'paid' | 'failed') {
    if (result === 'paid') {
      const externalReference = window.prompt('Enter the actual M-Pesa/bank receipt or transaction reference:');
      if (!externalReference?.trim()) return;
      if (!window.confirm('Confirm the external provider/bank shows this transfer succeeded. This records the transfer; it does not send money.')) return;
      await sendAction({ action: 'complete_attempt', batchId: batch.id, result, externalReference: externalReference.trim() }, batch.id);
      return;
    }
    const note = window.prompt('Explain how the external transfer was confirmed as failed (at least 5 characters):');
    if (!note || note.trim().length < 5) return;
    await sendAction({ action: 'complete_attempt', batchId: batch.id, result, note: note.trim() }, batch.id);
  }

  return (
    <main className="min-h-screen bg-slate-50 p-4 pb-24 text-slate-950 sm:p-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-6">
          <div>
            <Link href="/lord/merchants" className="mb-3 inline-flex items-center gap-2 text-xs font-black uppercase tracking-wide text-slate-500 hover:text-primary">
              <ArrowLeft size={14} /> Merchant operations
            </Link>
            <p className="text-xs font-black uppercase tracking-[0.2em] text-primary">Finance · two-person review</p>
            <h1 className="mt-2 text-3xl font-black sm:text-4xl">Merchant settlement ledger</h1>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">Gross sales are recalculated from payment-verified, delivered, merchant-traced order items. Finance must allocate merchant commission, refunds, fees, and adjustments using the merchant’s agreement and source evidence.</p>
          </div>
          <Button type="button" variant="outline" onClick={() => void loadQueue()} disabled={loading} className="h-11 rounded-xl bg-white">
            <RefreshCw className={`mr-2 h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh queue
          </Button>
        </header>

        <aside className="flex gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
          <AlertTriangle className="mt-1 h-5 w-5 shrink-0" />
          <p><strong>Manual transfers only.</strong> Starting an attempt does not send money. An authorized finance operator must make the transfer through a separately configured provider/bank, then record its actual receipt. PayHero/Daraja checkout credentials do not enable merchant disbursements.</p>
        </aside>

        {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}</p>}
        {message && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">{message}</p>}
        {totals.overdue > 0 && <p role="alert" className="rounded-xl border border-amber-300 bg-amber-100 p-4 text-sm font-bold text-amber-950">{totals.overdue} settlement{totals.overdue === 1 ? '' : 's'} awaiting independent review for 24 hours or more.</p>}

        <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {([
            { label: 'Unreviewed batches', count: batches.filter(batch => batch.status === 'pending_review').length, amount: money(totals.review), Icon: Clock3 },
            { label: 'Approved / processing', count: batches.filter(batch => ['approved', 'processing'].includes(batch.status)).length, amount: money(totals.approved), Icon: ShieldCheck },
            { label: 'Recorded paid', count: batches.filter(batch => batch.status === 'paid').length, amount: money(totals.paid), Icon: CheckCircle2 },
            { label: 'Open merchant requests', count: requests.length, amount: `${requests.filter(item => item.destination?.status !== 'verified').length} need destination review`, Icon: AlertTriangle }
          ] satisfies Array<{ label: string; count: number; amount: string; Icon: typeof Clock3 }>).map(({ label, count, amount, Icon: SummaryIcon }) => {
            return (
              <article key={label} className="rounded-2xl border border-slate-200 bg-white p-5">
                <SummaryIcon className="h-5 w-5 text-primary" />
                <p className="mt-4 text-2xl font-black">{count}</p>
                <p className="text-xs font-bold uppercase tracking-wide text-slate-500">{label}</p>
                <p className="mt-2 text-sm font-semibold text-slate-700">{amount}</p>
              </article>
            );
          })}
        </section>

        {selectedRequest && (
          <form onSubmit={createSettlement} className="space-y-4 rounded-2xl border border-sky-200 bg-sky-50 p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-black text-sky-950">Prepare settlement · {selectedRequest.businessName}</h2>
                <p className="mt-1 text-xs text-sky-900">Request #{selectedRequest.id} · orders {selectedRequest.orderIds.map(id => `#${id}`).join(', ')}</p>
              </div>
              <button type="button" onClick={() => setSelectedRequest(null)} className="text-sm font-bold text-slate-600 underline">Close</button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {([
                { label: 'Commission (KES)', value: commission, setValue: setCommission },
                { label: 'Allocated refunds (KES)', value: refunds, setValue: setRefunds },
                { label: 'Allocated gateway fees (KES)', value: fees, setValue: setFees },
                { label: 'Adjustment ± (KES)', value: adjustment, setValue: setAdjustment }
              ] satisfies Array<{ label: string; value: string; setValue: Dispatch<SetStateAction<string>> }>).map(({ label, value, setValue }) => (
                <label key={label} className="grid gap-1 text-xs font-bold text-slate-700">
                  {label}
                  <input
                    type="number"
                    min={label === 'Adjustment ± (KES)' ? '-100000000' : '0'}
                    max="100000000"
                    step="0.01"
                    value={value}
                    onChange={event => setValue(event.target.value)}
                    className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"
                  />
                </label>
              ))}
            </div>
            <label className="grid gap-1 text-xs font-bold text-slate-700">
              Agreement and allocation evidence
              <textarea value={basisNote} onChange={event => setBasisNote(event.target.value)} minLength={5} maxLength={1000} required rows={3} placeholder="Reference the agreed commission, refund allocation, fee policy, and any adjustment source." className="rounded-lg border border-slate-300 bg-white p-3 text-sm font-normal" />
            </label>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white p-3 text-sm">
              <span>Recorded request value (preview only): <strong>{money(selectedRequest.recordedItemValueKsh)}</strong></span>
              <span>Net preview: <strong>{preview?.ok && typeof preview.netAmountKsh === 'number' ? money(preview.netAmountKsh) : preview?.error || 'Check inputs'}</strong></span>
            </div>
            <p className="text-xs leading-5 text-slate-600">The server recalculates eligible sales when saving. Refund and fee figures are finance-entered allocations because existing records are order-level and do not identify a merchant share. The payout amount is not promised until the second finance reviewer approves it.</p>
            <Button type="submit" disabled={!preview?.ok || basisNote.trim().length < 5 || workingId === `create:${selectedRequest.id}`} className="rounded-xl">
              {workingId === `create:${selectedRequest.id}` ? 'Preparing…' : 'Create for independent review'}
            </Button>
          </form>
        )}

        <section className="space-y-3">
          <div>
            <h2 className="text-xl font-black">Merchant statement requests</h2>
            <p className="mt-1 text-sm text-slate-600">Requests do not create a payable until Finance reconciles the order evidence.</p>
          </div>
          {requests.map(statement => {
            const age = ageHours(statement.requestedAt);
            const destinationReady = statement.destination?.status === 'verified';
            return (
              <article key={statement.id} className="rounded-2xl border border-slate-200 bg-white p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="font-black">{statement.businessName}</h3>
                    <p className="mt-1 text-xs text-slate-600">Request #{statement.id} · {statement.orderIds.length} order{statement.orderIds.length === 1 ? '' : 's'} · {dateTime(statement.requestedAt)} · waiting {age}h</p>
                    <p className="mt-1 text-sm">Recorded item value: <strong>{money(statement.recordedItemValueKsh)}</strong> <span className="text-xs text-slate-500">(preview, not a payable)</span></p>
                    <p className="mt-1 text-xs text-slate-600">Destination: {statement.destination
                      ? `${statement.destination.method === 'mpesa' ? 'M-Pesa' : 'Bank'} · ends ${statement.destination.accountLastFour} · ${statement.destination.status.replaceAll('_', ' ')}`
                      : 'not submitted'}</p>
                  </div>
                  <Button
                    type="button"
                    disabled={!destinationReady}
                    onClick={() => {
                      setSelectedRequest(statement);
                      setCommission('0');
                      setRefunds('0');
                      setFees('0');
                      setAdjustment('0');
                      setBasisNote('');
                    }}
                    className="rounded-xl"
                  >
                    {destinationReady ? 'Prepare settlement' : 'Verify destination first'}
                  </Button>
                </div>
                {!destinationReady && <Link href={`/lord/merchants?application=${encodeURIComponent(statement.applicationId)}`} className="mt-3 inline-block text-xs font-bold text-primary underline">Open merchant record to verify destination</Link>}
              </article>
            );
          })}
          {!loading && requests.length === 0 && <p className="rounded-xl bg-white p-5 text-sm text-slate-500">No unprocessed merchant payout requests.</p>}
        </section>

        <section className="space-y-3">
          <div>
            <h2 className="text-xl font-black">Settlement history</h2>
            <p className="mt-1 text-sm text-slate-600">Paid means Finance recorded an actual external receipt. All changes and retry attempts are retained.</p>
          </div>
          {batches.map(batch => {
            const age = ageHours(batch.created_at);
            const destinationReady = batch.destination?.status === 'verified';
            const busy = workingId === batch.id;
            return (
              <article key={batch.id} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-black">{batch.application?.trading_name || batch.application?.business_name || 'Merchant business'}</h3>
                      <span className={`rounded-full px-3 py-1 text-xs font-black uppercase ${statusStyle(batch.status)}`}>{batch.status.replaceAll('_', ' ')}</span>
                    </div>
                    <p className="mt-1 text-xs text-slate-600">Batch {batch.id.slice(0, 8)} · created by {batch.created_by} · {dateTime(batch.created_at)} · {age}h old</p>
                    <p className="mt-1 text-xs text-slate-600">{batch.destination?.method === 'mpesa' ? 'M-Pesa' : 'Bank'} destination ending {batch.destination_last_four} · {batch.orders.length} orders: {batch.orders.map(order => `#${order.orderId}`).join(', ')}</p>
                  </div>
                  <p className="text-xl font-black">{money(Number(batch.net_amount_ksh))}</p>
                </div>
                <dl className="grid gap-2 text-xs sm:grid-cols-2 lg:grid-cols-5">
                  <div><dt className="text-slate-500">Gross verified item sales</dt><dd className="font-bold">{money(Number(batch.gross_sales_ksh))}</dd></div>
                  <div><dt className="text-slate-500">Commission</dt><dd className="font-bold">−{money(Number(batch.commission_ksh))}</dd></div>
                  <div><dt className="text-slate-500">Allocated refunds</dt><dd className="font-bold">−{money(Number(batch.allocated_refunds_ksh))}</dd></div>
                  <div><dt className="text-slate-500">Allocated gateway fees</dt><dd className="font-bold">−{money(Number(batch.allocated_gateway_fees_ksh))}</dd></div>
                  <div><dt className="text-slate-500">Adjustment</dt><dd className="font-bold">{Number(batch.adjustment_ksh) < 0 ? '−' : '+'}{money(Math.abs(Number(batch.adjustment_ksh)))}</dd></div>
                </dl>
                <p className="rounded-lg bg-slate-50 p-3 text-xs leading-5 text-slate-700"><strong>Basis/evidence:</strong> {batch.basis_note}</p>
                {batch.review_note && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950"><strong>Finance note:</strong> {batch.review_note}</p>}
                {batch.status === 'paid' && <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">Paid {batch.paid_at ? dateTime(batch.paid_at) : ''} · receipt {batch.payment_reference}</p>}
                {batch.attempts.length > 0 && (
                  <div className="space-y-1 text-xs text-slate-600">
                    <p className="font-bold">Manual transfer attempts</p>
                    {batch.attempts.map(attempt => <p key={attempt.id}>Attempt {attempt.attempt_number}: {attempt.status} · started by {attempt.started_by}{attempt.external_reference ? ` · receipt ${attempt.external_reference}` : ''}{attempt.failure_reason ? ` · ${attempt.failure_reason}` : ''}</p>)}
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  {batch.status === 'pending_review' && <>
                    <Button type="button" disabled={busy} onClick={() => void review(batch, 'approved')} className="rounded-xl">Approve (second reviewer)</Button>
                    <Button type="button" disabled={busy} onClick={() => void review(batch, 'rejected')} variant="outline" className="rounded-xl">Reject with reason</Button>
                  </>}
                  {batch.status === 'failed' && <Button type="button" disabled={busy} onClick={() => void review(batch, 'approved')} className="rounded-xl">Approve retry (new reviewer)</Button>}
                  {batch.status === 'approved' && <Button type="button" disabled={busy || !destinationReady} onClick={() => void startAttempt(batch)} className="rounded-xl">Start manual payout record</Button>}
                  {batch.status === 'processing' && <>
                    <Button type="button" disabled={busy} onClick={() => void completeAttempt(batch, 'paid')} className="rounded-xl">Record confirmed payment</Button>
                    <Button type="button" disabled={busy} onClick={() => void completeAttempt(batch, 'failed')} variant="outline" className="rounded-xl">Record confirmed failure</Button>
                  </>}
                  {batch.status === 'paid' && <span className="inline-flex items-center gap-2 text-sm font-bold text-emerald-800"><CheckCircle2 size={16} /> Receipt recorded</span>}
                </div>
              </article>
            );
          })}
          {!loading && batches.length === 0 && <p className="rounded-xl bg-white p-5 text-sm text-slate-500">No settlement batches have been created yet.</p>}
        </section>
      </div>
    </main>
  );
}
