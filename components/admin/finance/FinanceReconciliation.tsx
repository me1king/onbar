'use client';

import * as React from 'react';
import { AlertCircle, CheckCircle2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { formatPrice } from '@/lib/utils';
import type { FinanceJournalLine, FinanceReconciliationImport } from '@/lib/adminFinanceTypes';

type OrderReceipt = {
  id: string;
  reference: string;
  amount: number;
  createdAt: string;
};

export default function FinanceReconciliation({
  imports,
  journal,
  canRecord,
  error,
  onRefresh
}: {
  imports: FinanceReconciliationImport[];
  journal: FinanceJournalLine[];
  canRecord: boolean;
  error: string | null;
  onRefresh: () => void;
}) {
  const [source, setSource] = React.useState('PayHero');
  const [externalReference, setExternalReference] = React.useState('');
  const [amount, setAmount] = React.useState('');
  const [selectedTransactions, setSelectedTransactions] = React.useState<Record<string, string>>({});
  const [matchNotes, setMatchNotes] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState<string | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [statusMessage, setStatusMessage] = React.useState<string | null>(null);

  const receipts = React.useMemo(() => {
    const grouped = new Map<string, OrderReceipt>();
    for (const line of journal) {
      if (line.account_code !== 'CUSTOMER_RECEIVABLE' || line.transaction.reference_type !== 'ORDER') continue;
      const current = grouped.get(line.transaction_id) || {
        id: line.transaction_id,
        reference: line.transaction.reference_id,
        amount: 0,
        createdAt: line.transaction.created_at
      };
      current.amount += Number(line.debit || 0) - Number(line.credit || 0);
      grouped.set(line.transaction_id, current);
    }
    return [...grouped.values()].filter(receipt => receipt.amount > 0);
  }, [journal]);
  const alreadyMatched = new Set(imports
    .map(record => record.match?.journal_transaction_id)
    .filter((id): id is string => Boolean(id)));

  async function importSettlement(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy('import');
    setActionError(null);
    setStatusMessage(null);
    try {
      const response = await fetch('/api/admin/finance-reconciliation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source, externalReference, amount: Number(amount) })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Settlement record could not be imported.');
      setExternalReference('');
      setAmount('');
      setStatusMessage('Settlement record imported. It remains unreconciled until an exact order amount is confirmed.');
      onRefresh();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Settlement record could not be imported.');
    } finally {
      setBusy(null);
    }
  }

  async function matchSettlement(record: FinanceReconciliationImport) {
    const journalTransactionId = selectedTransactions[record.id];
    const matchNote = matchNotes[record.id]?.trim() || '';
    if (!journalTransactionId) {
      setActionError('Choose an exact-amount order journal candidate.');
      return;
    }
    setBusy(record.id);
    setActionError(null);
    setStatusMessage(null);
    try {
      const response = await fetch('/api/admin/finance-reconciliation', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ importId: record.id, journalTransactionId, matchNote })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Settlement match could not be saved.');
      setStatusMessage('Settlement was matched and audit-recorded.');
      onRefresh();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Settlement match could not be saved.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card className="space-y-5 rounded-3xl border-slate-100 bg-white p-5 shadow-sm sm:p-7">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-700"><Upload size={19} /></span>
        <div>
          <h2 className="font-black text-slate-900">Payment settlement reconciliation</h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-500">Manually enter a line from your provider/bank statement, then match it to one completed order. Amounts must match exactly.</p>
        </div>
      </div>

      {error && <p role="alert" className="rounded-xl bg-amber-50 p-3 text-xs text-amber-900">{error}</p>}
      {canRecord && (
        <form onSubmit={event => void importSettlement(event)} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="space-y-1">
            <span className="text-[9px] font-black uppercase tracking-widest text-slate-500">Provider / statement source</span>
            <Input value={source} onChange={event => setSource(event.target.value)} maxLength={80} required className="h-11 rounded-xl" />
          </label>
          <label className="space-y-1">
            <span className="text-[9px] font-black uppercase tracking-widest text-slate-500">External reference</span>
            <Input value={externalReference} onChange={event => setExternalReference(event.target.value)} maxLength={160} required className="h-11 rounded-xl" />
          </label>
          <label className="space-y-1">
            <span className="text-[9px] font-black uppercase tracking-widest text-slate-500">Statement amount (KES)</span>
            <Input type="number" min="0.01" step="0.01" value={amount} onChange={event => setAmount(event.target.value)} required className="h-11 rounded-xl" />
          </label>
          <div className="flex items-end">
            <Button type="submit" disabled={busy !== null} className="h-11 w-full rounded-xl">{busy === 'import' ? 'Importing…' : 'Import statement line'}</Button>
          </div>
        </form>
      )}

      <p className="flex items-start gap-2 rounded-xl border border-amber-100 bg-amber-50 p-3 text-[10px] leading-relaxed text-amber-900">
        <AlertCircle size={14} className="mt-0.5 shrink-0" />
        This is a manual statement-entry workflow, not a live PayHero/Daraja/bank feed. Net settlement batches, gateway-fee deductions, split payments, or unmatched values stay pending; do not force a match.
      </p>
      {actionError && <p role="alert" className="text-xs font-semibold text-rose-700">{actionError}</p>}
      {statusMessage && <p role="status" className="text-xs font-semibold text-emerald-700">{statusMessage}</p>}

      <div className="max-h-[28rem] space-y-3 overflow-y-auto border-t border-slate-100 pt-4">
        {imports.length ? imports.map(record => {
          const candidates = receipts.filter(receipt =>
            !alreadyMatched.has(receipt.id)
            && Math.round(receipt.amount * 100) === Math.round(Number(record.amount) * 100)
          );
          const isMatched = Boolean(record.match);
          return (
            <div key={record.id} className="space-y-3 rounded-2xl border border-slate-100 bg-slate-50 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-black text-slate-900">{record.source} · {formatPrice(record.amount)}</p>
                  <p className="mt-1 text-[10px] text-slate-500">Reference: {record.external_reference} · {new Date(record.created_at).toLocaleDateString()}</p>
                </div>
                <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[9px] font-black uppercase ${isMatched ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                  {isMatched ? <CheckCircle2 size={12} /> : <AlertCircle size={12} />}
                  {isMatched ? 'Matched' : 'Needs review'}
                </span>
              </div>
              {record.match ? (
                <p className="text-[10px] text-slate-600">Matched to journal order #{journal.find(line => line.transaction_id === record.match?.journal_transaction_id)?.transaction.reference_id || 'record'} by {record.match.matched_by}: {record.match.match_note}</p>
              ) : canRecord ? (
                candidates.length ? (
                  <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                    <select
                      value={selectedTransactions[record.id] || ''}
                      onChange={event => setSelectedTransactions(current => ({ ...current, [record.id]: event.target.value }))}
                      className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold"
                    >
                      <option value="">Choose exact amount order</option>
                      {candidates.map(candidate => (
                        <option key={candidate.id} value={candidate.id}>Order #{candidate.reference} · {new Date(candidate.createdAt).toLocaleDateString()}</option>
                      ))}
                    </select>
                    <Input
                      value={matchNotes[record.id] || ''}
                      onChange={event => setMatchNotes(current => ({ ...current, [record.id]: event.target.value }))}
                      placeholder="How did you verify this?"
                      maxLength={240}
                      className="h-10 rounded-xl"
                    />
                    <Button type="button" disabled={busy !== null} onClick={() => void matchSettlement(record)} className="h-10 rounded-xl">
                      {busy === record.id ? 'Saving…' : 'Confirm match'}
                    </Button>
                  </div>
                ) : (
                  <p className="text-[10px] text-slate-500">No unmatched completed-order journal has this exact amount. Leave pending for review rather than forcing a match.</p>
                )
              ) : null}
            </div>
          );
        }) : <p className="text-xs text-slate-500">No provider or bank statement lines have been imported.</p>}
      </div>
    </Card>
  );
}
