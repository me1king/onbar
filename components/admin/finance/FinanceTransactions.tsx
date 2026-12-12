'use client';

import * as React from 'react';
import { AlertTriangle, ReceiptText, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { formatPrice } from '@/lib/utils';
import type { FinanceExpenseRow, FinanceRefundRow } from '@/lib/adminFinanceTypes';

const expenseCategories = [
  ['stock', 'Stock purchase'],
  ['rent', 'Rent'],
  ['payroll', 'Payroll'],
  ['utilities', 'Utilities'],
  ['delivery', 'Delivery'],
  ['marketing', 'Marketing'],
  ['packaging', 'Packaging'],
  ['gateway_fee', 'Payment gateway fee'],
  ['maintenance', 'Maintenance'],
  ['other', 'Other']
] as const;

function todayLocal() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export default function FinanceTransactions({
  expenses,
  refunds,
  canRecord,
  onRefresh
}: {
  expenses: FinanceExpenseRow[];
  refunds: FinanceRefundRow[];
  canRecord: boolean;
  onRefresh: () => void;
}) {
  const [incurredOn, setIncurredOn] = React.useState(todayLocal);
  const [category, setCategory] = React.useState<string>('other');
  const [description, setDescription] = React.useState('');
  const [expenseAmount, setExpenseAmount] = React.useState('');
  const [paymentStatus, setPaymentStatus] = React.useState<'paid' | 'unpaid'>('paid');
  const [receiptReference, setReceiptReference] = React.useState('');
  const [expenseLoading, setExpenseLoading] = React.useState(false);
  const [expenseError, setExpenseError] = React.useState<string | null>(null);
  const [expenseSuccess, setExpenseSuccess] = React.useState<string | null>(null);
  const expenseRequestId = React.useRef<string | null>(null);

  const [orderId, setOrderId] = React.useState('');
  const [refundAmount, setRefundAmount] = React.useState('');
  const [providerReference, setProviderReference] = React.useState('');
  const [refundReason, setRefundReason] = React.useState('');
  const [refundLoading, setRefundLoading] = React.useState(false);
  const [refundError, setRefundError] = React.useState<string | null>(null);
  const [refundSuccess, setRefundSuccess] = React.useState<string | null>(null);
  const refundRequestId = React.useRef<string | null>(null);

  const expenseFieldChanged = (update: () => void) => {
    expenseRequestId.current = null;
    setExpenseSuccess(null);
    update();
  };
  const refundFieldChanged = (update: () => void) => {
    refundRequestId.current = null;
    setRefundSuccess(null);
    update();
  };

  async function submitExpense(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setExpenseLoading(true);
    setExpenseError(null);
    try {
      const requestId = expenseRequestId.current || crypto.randomUUID();
      expenseRequestId.current = requestId;
      const response = await fetch('/api/admin/finance-expenses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestId,
          incurredOn,
          category,
          description,
          amount: Number(expenseAmount),
          paymentStatus,
          receiptReference
        })
      });
      const result = await response.json() as { error?: string; expenseId?: string };
      if (!response.ok) throw new Error(result.error || 'Expense could not be recorded.');
      expenseRequestId.current = null;
      setDescription('');
      setExpenseAmount('');
      setReceiptReference('');
      setExpenseSuccess('Expense and balanced journal entry recorded.');
      onRefresh();
    } catch (error) {
      setExpenseError(error instanceof Error ? error.message : 'Expense could not be recorded.');
    } finally {
      setExpenseLoading(false);
    }
  }

  async function submitRefund(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setRefundLoading(true);
    setRefundError(null);
    try {
      const requestId = refundRequestId.current || crypto.randomUUID();
      refundRequestId.current = requestId;
      const response = await fetch('/api/admin/finance-refunds', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestId,
          orderId: Number(orderId),
          amount: Number(refundAmount),
          providerReference,
          reason: refundReason
        })
      });
      const result = await response.json() as { error?: string; refundId?: string };
      if (!response.ok) throw new Error(result.error || 'Refund record could not be saved.');
      refundRequestId.current = null;
      setOrderId('');
      setRefundAmount('');
      setProviderReference('');
      setRefundReason('');
      setRefundSuccess('Confirmed refund and balanced journal entry recorded.');
      onRefresh();
    } catch (error) {
      setRefundError(error instanceof Error ? error.message : 'Refund record could not be saved.');
    } finally {
      setRefundLoading(false);
    }
  }

  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <Card className="space-y-5 rounded-3xl border-slate-100 bg-white p-5 shadow-sm sm:p-7">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700"><ReceiptText size={19} /></span>
          <div>
            <h2 className="font-black text-slate-900">Record an expense or stock purchase</h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-500">Each entry creates an append-only, balanced journal transaction linked to its receipt reference.</p>
          </div>
        </div>

        {canRecord ? (
          <form onSubmit={event => void submitExpense(event)} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1.5">
                <span className="text-[9px] font-black uppercase tracking-widest text-slate-500">Category</span>
                <select value={category} onChange={event => expenseFieldChanged(() => setCategory(event.target.value))} className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-bold">
                  {expenseCategories.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
              <label className="space-y-1.5">
                <span className="text-[9px] font-black uppercase tracking-widest text-slate-500">Date incurred</span>
                <Input type="date" value={incurredOn} onChange={event => expenseFieldChanged(() => setIncurredOn(event.target.value))} required className="h-11 rounded-xl" />
              </label>
              <label className="space-y-1.5">
                <span className="text-[9px] font-black uppercase tracking-widest text-slate-500">Amount (KES)</span>
                <Input type="number" min="0.01" step="0.01" value={expenseAmount} onChange={event => expenseFieldChanged(() => setExpenseAmount(event.target.value))} required className="h-11 rounded-xl" />
              </label>
              <label className="space-y-1.5">
                <span className="text-[9px] font-black uppercase tracking-widest text-slate-500">Payment state</span>
                <select value={paymentStatus} onChange={event => expenseFieldChanged(() => setPaymentStatus(event.target.value as 'paid' | 'unpaid'))} className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-bold">
                  <option value="paid">Paid</option>
                  <option value="unpaid">Unpaid · accounts payable</option>
                </select>
              </label>
            </div>
            <Input value={description} onChange={event => expenseFieldChanged(() => setDescription(event.target.value))} placeholder="What was purchased or paid for?" maxLength={240} required className="h-11 rounded-xl" />
            <Input value={receiptReference} onChange={event => expenseFieldChanged(() => setReceiptReference(event.target.value))} placeholder="Receipt or supplier invoice reference (optional)" maxLength={120} className="h-11 rounded-xl" />
            <p className="text-[10px] leading-relaxed text-slate-500">Stock purchases are recorded to inventory, not expensed immediately; costs flow to cost of goods sold as completed orders are journaled.</p>
            <Button type="submit" disabled={expenseLoading} className="rounded-xl">{expenseLoading ? 'Recording…' : 'Record expense'}</Button>
            {expenseError && <p role="alert" className="text-xs font-semibold text-rose-700">{expenseError}</p>}
            {expenseSuccess && <p role="status" className="text-xs font-semibold text-emerald-700">{expenseSuccess}</p>}
          </form>
        ) : (
          <p className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">Your admin role can view finance data but cannot post expenses or refunds.</p>
        )}

        <div className="max-h-60 space-y-2 overflow-y-auto border-t border-slate-100 pt-4">
          <h3 className="text-[9px] font-black uppercase tracking-widest text-slate-500">Recent expense entries</h3>
          {expenses.length ? expenses.slice(0, 8).map(expense => (
            <div key={expense.id} className="flex items-start justify-between gap-3 rounded-xl bg-slate-50 p-3">
              <div className="min-w-0">
                <p className="truncate text-xs font-bold text-slate-800">{expense.description}</p>
                <p className="mt-1 text-[10px] text-slate-500">{expense.incurred_on} · {expense.category} · {expense.payment_status}</p>
                {expense.receipt_reference && <p className="text-[10px] text-slate-400">Ref: {expense.receipt_reference}</p>}
              </div>
              <span className="shrink-0 text-xs font-black text-slate-800">{formatPrice(expense.amount)}</span>
            </div>
          )) : <p className="text-xs text-slate-500">No expense records have been entered.</p>}
        </div>
      </Card>

      <Card className="space-y-5 rounded-3xl border-slate-100 bg-white p-5 shadow-sm sm:p-7">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-700"><RotateCcw size={19} /></span>
          <div>
            <h2 className="font-black text-slate-900">Record a completed refund</h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-500">Refund entry reduces sales and cash. It does not send money to the customer.</p>
          </div>
        </div>

        {canRecord && (
          <>
            <p className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-[10px] leading-relaxed text-amber-900">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" />
              First issue and confirm the refund in PayHero, Daraja, or your bank. Then enter its actual unique provider reference here.
            </p>
            <form onSubmit={event => void submitRefund(event)} className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <Input type="number" min="1" step="1" value={orderId} onChange={event => refundFieldChanged(() => setOrderId(event.target.value))} placeholder="Completed order ID" required className="h-11 rounded-xl" />
                <Input type="number" min="0.01" step="0.01" value={refundAmount} onChange={event => refundFieldChanged(() => setRefundAmount(event.target.value))} placeholder="Actual refund amount (KES)" required className="h-11 rounded-xl" />
              </div>
              <Input value={providerReference} onChange={event => refundFieldChanged(() => setProviderReference(event.target.value))} placeholder="Actual provider refund reference" maxLength={160} required className="h-11 rounded-xl" />
              <Input value={refundReason} onChange={event => refundFieldChanged(() => setRefundReason(event.target.value))} placeholder="Reason for refund" maxLength={240} required className="h-11 rounded-xl" />
              <Button type="submit" disabled={refundLoading} variant="outline" className="rounded-xl">{refundLoading ? 'Recording…' : 'Record confirmed refund'}</Button>
              {refundError && <p role="alert" className="text-xs font-semibold text-rose-700">{refundError}</p>}
              {refundSuccess && <p role="status" className="text-xs font-semibold text-emerald-700">{refundSuccess}</p>}
            </form>
          </>
        )}

        <div className="max-h-60 space-y-2 overflow-y-auto border-t border-slate-100 pt-4">
          <h3 className="text-[9px] font-black uppercase tracking-widest text-slate-500">Recent refund records</h3>
          {refunds.length ? refunds.slice(0, 8).map(refund => (
            <div key={refund.id} className="flex items-start justify-between gap-3 rounded-xl bg-slate-50 p-3">
              <div className="min-w-0">
                <p className="truncate text-xs font-bold text-slate-800">Order #{refund.order_id} · {refund.reason}</p>
                <p className="mt-1 text-[10px] text-slate-500">Provider ref: {refund.provider_reference} · {new Date(refund.created_at).toLocaleDateString()}</p>
              </div>
              <span className="shrink-0 text-xs font-black text-rose-700">−{formatPrice(refund.amount)}</span>
            </div>
          )) : <p className="text-xs text-slate-500">No refund records have been entered.</p>}
        </div>
      </Card>
    </div>
  );
}
