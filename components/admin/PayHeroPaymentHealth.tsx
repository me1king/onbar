'use client';

import { useCallback, useEffect, useState } from 'react';
import { Activity, CheckCircle2, Clock3, RefreshCw, ShieldAlert, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';

type ConnectionStatus = 'connected' | 'slow' | 'down' | 'not_configured' | 'not_testable';

type PaymentAttempt = {
  orderId: number;
  amountKsh: number;
  status: string;
  createdAt: string;
  updatedAt: string;
};

type HealthReport = {
  checkedAt: string;
  activeDrinkProvider: string;
  connection: {
    status: ConnectionStatus;
    latencyMs: number | null;
    detail: string;
  };
  summary: {
    total: number;
    paid: number;
    failed: number;
    awaiting: number;
    needsReview: number;
  };
  totalRecentAttempts: number;
  recentAttemptsTruncated: boolean;
  recentAttempts: PaymentAttempt[];
  latestAttempt: PaymentAttempt | null;
  latestPaid: {
    orderId: number;
    amountKsh: number;
    updatedAt: string;
  } | null;
};

type HealthResponse = HealthReport & { error?: string };

const STATUS_LABELS: Record<ConnectionStatus, string> = {
  connected: 'API reachable',
  slow: 'API is slow',
  down: 'Check failed',
  not_configured: 'Not configured',
  not_testable: 'Cannot verify yet'
};

function connectionStyles(status: ConnectionStatus) {
  if (status === 'connected') return 'border-emerald-200 bg-emerald-50 text-emerald-800';
  if (status === 'slow') return 'border-amber-200 bg-amber-50 text-amber-800';
  if (status === 'down' || status === 'not_configured') return 'border-rose-200 bg-rose-50 text-rose-800';
  return 'border-slate-200 bg-slate-50 text-slate-700';
}

function ConnectionIcon({ status }: { status: ConnectionStatus }) {
  if (status === 'connected') return <CheckCircle2 size={15} aria-hidden="true" />;
  if (status === 'slow' || status === 'not_testable') return <Clock3 size={15} aria-hidden="true" />;
  if (status === 'down' || status === 'not_configured') return <XCircle size={15} aria-hidden="true" />;
  return <Activity size={15} aria-hidden="true" />;
}

function formatTime(value: string | null | undefined) {
  if (!value) return 'Never';
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toLocaleString() : 'Unknown';
}

function formatAmount(value: number) {
  return `KES ${value.toLocaleString('en-KE', { maximumFractionDigits: 2 })}`;
}

function paymentStatusLabel(status: string) {
  switch (status.toLowerCase()) {
    case 'paid': return 'Verified paid';
    case 'failed': return 'Failed';
    case 'queued': return 'Prompt sent · awaiting result';
    case 'initializing': return 'Starting payment';
    case 'unknown': return 'Unconfirmed · check';
    case 'review': return 'Needs review';
    default: return 'Unrecognized · check';
  }
}

export default function PayHeroPaymentHealth() {
  const [report, setReport] = useState<HealthReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/admin/payhero/health', {
        cache: 'no-store',
        signal: AbortSignal.timeout(12_000)
      });
      const result = await response.json() as HealthResponse;
      if (!response.ok) throw new Error(result.error || 'PayHero payment health could not be loaded.');
      setReport(result);
    } catch (cause) {
      console.error('[PayHeroPaymentHealth] Could not refresh payment health:', cause);
      setError(cause instanceof Error && cause.name === 'TimeoutError'
        ? 'The PayHero health check timed out. Retry or check the server connection.'
        : cause instanceof Error ? cause.message : 'PayHero payment health could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  return (
    <Card className="rounded-[2rem] border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Activity size={18} className="text-violet-700" aria-hidden="true" />
            <h2 className="text-lg font-black uppercase tracking-tight text-slate-900">PayHero payment health</h2>
          </div>
          <p className="mt-1 text-sm leading-relaxed text-slate-500">
            Drink checkout · Verified payments, failed prompts, and recent provider status.
          </p>
        </div>
        <Button type="button" variant="outline" onClick={() => void refresh()} disabled={loading} className="shrink-0 rounded-xl">
          <RefreshCw size={15} className={`mr-2 ${loading ? 'animate-spin' : ''}`} />
          {loading ? 'Checking…' : 'Refresh payment status'}
        </Button>
      </div>

      {error && (
        <div role="alert" className="mt-5 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          <ShieldAlert size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {loading && !report ? (
        <p className="mt-6 animate-pulse text-sm font-medium text-slate-500">Checking PayHero configuration and recent payments…</p>
      ) : report ? (
        <>
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold ${connectionStyles(report.connection.status)}`}>
              <ConnectionIcon status={report.connection.status} />
              {STATUS_LABELS[report.connection.status]}
              {report.connection.latencyMs !== null && ` · ${report.connection.latencyMs} ms`}
            </span>
            <span className="text-xs text-slate-500">
              {report.activeDrinkProvider === 'payhero'
                ? 'Selected for new drink orders'
                : `Not selected for new drink orders · active: ${report.activeDrinkProvider}`}
            </span>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-slate-600">{report.connection.detail}</p>

          <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              ['Verified paid · 24h', report.summary.paid, 'text-emerald-700'],
              ['Failed · 24h', report.summary.failed, 'text-rose-700'],
              ['Awaiting result · 24h', report.summary.awaiting, 'text-amber-700'],
              ['Needs review · 24h', report.summary.needsReview, 'text-violet-700']
            ].map(([label, value, color]) => (
              <div key={label} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">{label}</p>
                <p className={`mt-1 text-2xl font-black ${color}`}>{value}</p>
              </div>
            ))}
          </div>

          <div className="mt-4 grid gap-3 text-xs sm:grid-cols-2">
            <p className="rounded-xl border border-slate-200 p-3 text-slate-600">
              <strong className="text-slate-900">Latest attempt:</strong>{' '}
              {report.latestAttempt
                ? `Order #${report.latestAttempt.orderId} · ${paymentStatusLabel(report.latestAttempt.status)} · ${formatTime(report.latestAttempt.updatedAt)}`
                : 'No PayHero drink attempts in the last 24 hours.'}
            </p>
            <p className="rounded-xl border border-slate-200 p-3 text-slate-600">
              <strong className="text-slate-900">Last verified payment:</strong>{' '}
              {report.latestPaid
                ? `Order #${report.latestPaid.orderId} · ${formatAmount(report.latestPaid.amountKsh)} · ${formatTime(report.latestPaid.updatedAt)}`
                : 'No verified PayHero drink payment recorded yet.'}
            </p>
          </div>

          {report.recentAttempts.length > 0 && (
            <div className="mt-5 overflow-x-auto">
              <table className="w-full min-w-[34rem] text-left text-xs">
                <caption className="mb-2 text-left font-bold text-slate-700">
                  Recent PayHero drink attempts · last 24 hours
                </caption>
                <thead>
                  <tr className="border-b border-slate-200 text-[10px] uppercase tracking-wide text-slate-500">
                    <th className="py-2 pr-3 font-bold">Order</th>
                    <th className="py-2 pr-3 font-bold">Amount</th>
                    <th className="py-2 pr-3 font-bold">Result</th>
                    <th className="py-2 font-bold">Last update</th>
                  </tr>
                </thead>
                <tbody>
                  {report.recentAttempts.slice(0, 10).map(attempt => (
                    <tr key={attempt.orderId} className="border-b border-slate-100 text-slate-600 last:border-0">
                      <td className="py-2.5 pr-3 font-semibold text-slate-900">#{attempt.orderId}</td>
                      <td className="py-2.5 pr-3">{formatAmount(attempt.amountKsh)}</td>
                      <td className="py-2.5 pr-3">{paymentStatusLabel(attempt.status)}</td>
                      <td className="py-2.5">{formatTime(attempt.updatedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {report.recentAttemptsTruncated && (
                <p className="mt-2 text-[11px] text-slate-500">
                  Counts cover the latest {report.recentAttempts.length} of {report.totalRecentAttempts} attempts; the list shows the latest 10.
                </p>
              )}
            </div>
          )}

          <p className="mt-4 text-[11px] leading-relaxed text-slate-500">
            Live reachability is checked read-only against a recent PayHero transaction when one exists. No payment prompts or test charges are sent. A customer declining an STK prompt is a failed payment, not proof that PayHero is down. This monitor covers drink checkout only; ticket-payment activity is not included.
            {' '}Last checked: {formatTime(report.checkedAt)}.
          </p>
        </>
      ) : null}
    </Card>
  );
}
