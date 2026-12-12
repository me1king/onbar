'use client';

import * as React from 'react';
import { AlertTriangle, Banknote, BookOpenCheck, CircleDollarSign } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { formatPrice } from '@/lib/utils';
import { summarizeFinanceJournal } from '@/lib/financeAccounting.mjs';
import type {
  FinanceExpenseRow,
  FinanceJournalLine,
  FinanceReconciliationImport,
  FinanceRefundRow
} from '@/lib/adminFinanceTypes';

function Metric({ label, value, detail, negative = false }: {
  label: string;
  value: string;
  detail?: string;
  negative?: boolean;
}) {
  return (
    <div className="rounded-2xl bg-slate-50 p-4">
      <p className="text-[9px] font-black uppercase tracking-widest text-slate-500">{label}</p>
      <p className={`mt-2 text-xl font-black tabular-nums ${negative ? 'text-rose-700' : 'text-slate-900'}`}>{value}</p>
      {detail && <p className="mt-1 text-[10px] leading-relaxed text-slate-500">{detail}</p>}
    </div>
  );
}

export default function FinanceReports({
  journal,
  expenses,
  refunds,
  reconciliationImports,
  journalError,
  journalTruncated
}: {
  journal: FinanceJournalLine[];
  expenses: FinanceExpenseRow[];
  refunds: FinanceRefundRow[];
  reconciliationImports: FinanceReconciliationImport[];
  journalError: string | null;
  journalTruncated: boolean;
}) {
  const since = React.useMemo(() => Date.now() - 365 * 24 * 60 * 60 * 1000, []);
  const reportLines = journal.filter(line => new Date(line.transaction.created_at).getTime() >= since);
  const report = summarizeFinanceJournal(reportLines);
  const paidExpenses = expenses
    .filter(expense => expense.payment_status === 'paid' && new Date(`${expense.incurred_on}T00:00:00`).getTime() >= since)
    .reduce((sum, expense) => sum + Number(expense.amount), 0);
  const recordedRefunds = refunds
    .filter(refund => new Date(refund.created_at).getTime() >= since)
    .reduce((sum, refund) => sum + Number(refund.amount), 0);
  const matchedReceipts = reconciliationImports
    .filter(record => record.match && new Date(record.created_at).getTime() >= since)
    .reduce((sum, record) => sum + Number(record.amount), 0);
  const reportUnavailable = Boolean(journalError) || journal.length === 0;
  const transactions = new Map<string, {
    referenceType: string;
    referenceId: string;
    description: string;
    createdBy: string;
    createdAt: string;
    debit: number;
    credit: number;
    accounts: Set<string>;
  }>();
  for (const line of journal) {
    const transaction = transactions.get(line.transaction_id) || {
      referenceType: line.transaction.reference_type,
      referenceId: line.transaction.reference_id,
      description: line.transaction.description,
      createdBy: line.transaction.created_by,
      createdAt: line.transaction.created_at,
      debit: 0,
      credit: 0,
      accounts: new Set<string>()
    };
    transaction.debit += Number(line.debit) || 0;
    transaction.credit += Number(line.credit) || 0;
    transaction.accounts.add(line.account_code);
    transactions.set(line.transaction_id, transaction);
  }
  const latestTransactions = [...transactions.values()]
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
    .slice(0, 20);

  return (
    <section className="space-y-5">
      <div className="grid gap-5 xl:grid-cols-2">
        <Card className="space-y-5 rounded-3xl border-slate-100 bg-white p-5 shadow-sm sm:p-7">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-700"><BookOpenCheck size={19} /></span>
          <div>
            <h2 className="font-black text-slate-900">Recorded profit & loss · 12 months</h2>
            <p className="mt-1 text-xs text-slate-500">Journal entries posted in this system. This is not a tax filing.</p>
          </div>
        </div>
        {reportUnavailable ? (
          <p role="status" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">
            {journalError || 'No finance journal records are available yet. Apply the finance migration and wait for completed orders or expenses to post.'}
          </p>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <Metric label="Recorded sales" value={formatPrice(report.revenue)} detail="Based on completed order totals" />
              <Metric label="Recorded returns" value={`−${formatPrice(report.returns)}`} negative />
              <Metric label="Net recorded sales" value={formatPrice(report.netRevenue)} />
              <Metric
                label="Cost of goods sold"
                value={report.costOfGoods === null ? 'Unavailable' : formatPrice(report.costOfGoods)}
                detail={!report.costsComplete ? 'At least one completed order is missing a verified unit cost.' : 'From checkout-time unit-cost snapshots'}
              />
              <Metric label="Gross profit" value={report.grossProfit === null ? 'Unavailable' : formatPrice(report.grossProfit)} />
              <Metric label="Operating expenses" value={formatPrice(report.operatingExpenses)} detail="Excludes stock purchases until sold" negative />
              <Metric label="Operating profit" value={report.operatingProfit === null ? 'Unavailable' : formatPrice(report.operatingProfit)} />
              <Metric label="Operating margin" value={report.netMarginPercent === null ? 'Unavailable' : `${report.netMarginPercent}%`} />
            </div>
            <p className="flex items-start gap-2 rounded-xl border border-amber-100 bg-amber-50 p-3 text-[10px] leading-relaxed text-amber-900">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" />
              Order totals are not split into tax liability until checkout tax calculation and tax configuration are connected. Verify with your accountant before using for statutory reporting.
            </p>
            {journalTruncated && <p role="status" className="text-[10px] font-semibold text-amber-800">This report reached its 5,000-line processing limit and may be incomplete.</p>}
          </>
        )}
        </Card>

        <Card className="space-y-5 rounded-3xl border-slate-100 bg-white p-5 shadow-sm sm:p-7">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-700"><Banknote size={19} /></span>
          <div>
            <h2 className="font-black text-slate-900">Cash movement records · 12 months</h2>
            <p className="mt-1 text-xs text-slate-500">Only imported and manually matched receipts count as verified inflows.</p>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Metric label="Matched provider receipts" value={formatPrice(matchedReceipts)} detail="Exact amount match to a completed-order journal" />
          <Metric label="Recorded paid expenses" value={`−${formatPrice(paidExpenses)}`} negative />
          <Metric label="Recorded confirmed refunds" value={`−${formatPrice(recordedRefunds)}`} negative />
          <Metric
            label="Recorded net cash movement"
            value={formatPrice(matchedReceipts - paidExpenses - recordedRefunds)}
            detail="Partial records only; not a bank balance or full cash-flow statement"
          />
        </div>
        <p className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-[10px] leading-relaxed text-slate-600">
          <CircleDollarSign size={14} className="mt-0.5 shrink-0" />
          Pending/unpaid expenses are liabilities, not cash outflows. Settlement lines that cannot be matched exactly remain excluded from verified inflows.
        </p>
        </Card>
      </div>

      <Card className="space-y-4 rounded-3xl border-slate-100 bg-white p-5 shadow-sm sm:p-7">
        <div>
          <h2 className="font-black text-slate-900">Audit journal trail</h2>
          <p className="mt-1 text-xs text-slate-500">Each transaction is source-linked, append-only, and checked for balanced debits and credits.</p>
        </div>
        {latestTransactions.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] text-left text-xs">
              <thead className="border-b border-slate-100 text-[9px] uppercase tracking-widest text-slate-400">
                <tr>
                  <th className="py-2">Date</th>
                  <th className="py-2">Source</th>
                  <th className="py-2">Reference</th>
                  <th className="py-2">Accounts</th>
                  <th className="py-2">Recorded by</th>
                  <th className="py-2 text-right">Debits</th>
                  <th className="py-2 text-right">Credits</th>
                  <th className="py-2 text-right">Balance</th>
                </tr>
              </thead>
              <tbody>
                {latestTransactions.map(transaction => {
                  const balanced = Math.abs(transaction.debit - transaction.credit) < 0.005;
                  return (
                    <tr key={`${transaction.referenceType}:${transaction.referenceId}`} className="border-b border-slate-50 align-top">
                      <td className="py-3 text-slate-600">{new Date(transaction.createdAt).toLocaleDateString()}</td>
                      <td className="py-3 font-bold text-slate-700">{transaction.referenceType}</td>
                      <td className="py-3">
                        <p className="font-bold text-slate-800">{transaction.referenceId}</p>
                        <p className="mt-1 max-w-xs truncate text-[10px] text-slate-500">{transaction.description}</p>
                      </td>
                      <td className="py-3 text-[10px] text-slate-600">{[...transaction.accounts].join(', ')}</td>
                      <td className="py-3 text-slate-600">{transaction.createdBy}</td>
                      <td className="py-3 text-right tabular-nums">{formatPrice(transaction.debit)}</td>
                      <td className="py-3 text-right tabular-nums">{formatPrice(transaction.credit)}</td>
                      <td className={`py-3 text-right font-black ${balanced ? 'text-emerald-700' : 'text-rose-700'}`}>{balanced ? 'Balanced' : 'Review'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <p className="text-xs text-slate-500">No journal entries have been posted yet.</p>}
      </Card>
    </section>
  );
}
