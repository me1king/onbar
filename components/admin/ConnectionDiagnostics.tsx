'use client';

import { useCallback, useEffect, useState } from 'react';
import { Activity, CheckCircle2, Clock3, RefreshCw, ShieldAlert, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import type { CheckoutReadinessCheck, CheckoutReadinessStatus } from '@/lib/checkoutReadiness';

type CheckStatus = 'connected' | 'slow' | 'down' | 'configured' | 'not_configured' | 'disabled';

interface ConnectionCheck {
  id: string;
  label: string;
  status: CheckStatus;
  latencyMs: number | null;
  detail: string;
}

interface HealthResponse {
  checkedAt: string;
  checks: ConnectionCheck[];
  checkout: {
    checkedAt: string;
    status: CheckoutReadinessStatus;
    summary: string;
    activeProvider: string;
    checks: CheckoutReadinessCheck[];
    blockers: string[];
    warnings: string[];
    lastVerifiedPayment: {
      orderId: number;
      provider: string;
      amountKsh: number;
      verifiedAt: string;
    } | null;
  };
  error?: string;
}

const STATUS_LABELS: Record<CheckStatus, string> = {
  connected: 'Connected',
  slow: 'Slow',
  down: 'Down',
  configured: 'Configured',
  not_configured: 'Not configured',
  disabled: 'Disabled'
};

function statusStyles(status: CheckStatus) {
  if (status === 'connected') return 'border-emerald-200 bg-emerald-50 text-emerald-800';
  if (status === 'slow') return 'border-amber-200 bg-amber-50 text-amber-800';
  if (status === 'down') return 'border-rose-200 bg-rose-50 text-rose-800';
  return 'border-slate-200 bg-slate-50 text-slate-600';
}

function StatusIcon({ status }: { status: CheckStatus }) {
  if (status === 'connected') return <CheckCircle2 size={16} aria-hidden="true" />;
  if (status === 'slow') return <Clock3 size={16} aria-hidden="true" />;
  if (status === 'down') return <XCircle size={16} aria-hidden="true" />;
  return <Activity size={16} aria-hidden="true" />;
}

function readinessStyles(status: CheckoutReadinessStatus) {
  if (status === 'ready') return 'border-emerald-200 bg-emerald-50 text-emerald-800';
  if (status === 'blocked') return 'border-rose-200 bg-rose-50 text-rose-800';
  return 'border-amber-200 bg-amber-50 text-amber-900';
}

function readinessLabel(status: CheckoutReadinessStatus, paymentVerified: boolean) {
  if (status === 'ready') return 'Ready · payment verified';
  if (status === 'blocked') return 'Blocked · action required';
  if (paymentVerified) return 'Setup warning · payment verified';
  return 'Ready to test · payment not verified';
}

export default function ConnectionDiagnostics() {
  const [report, setReport] = useState<HealthResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/admin/connection-health', {
        cache: 'no-store',
        signal: AbortSignal.timeout(25_000)
      });
      const result = await response.json() as HealthResponse;
      if (!response.ok) throw new Error(result.error || 'Connection diagnostics could not be loaded.');
      setReport(result);
    } catch (cause) {
      console.error('[ConnectionDiagnostics] Health checks failed:', cause);
      setError(cause instanceof Error && cause.name === 'TimeoutError'
        ? 'The diagnostics request timed out. Check the app server connection.'
        : cause instanceof Error ? cause.message : 'Connection diagnostics could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  return (
    <>
    <Card className="rounded-[2rem] border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-lg font-black uppercase tracking-tight text-slate-900">Checkout &amp; payment readiness</h2>
            {report?.checkout && (
              <span className={`rounded-full border px-3 py-1 text-[10px] font-black uppercase tracking-wide ${readinessStyles(report.checkout.status)}`}>
                {readinessLabel(
                  report.checkout.status,
                  report.checkout.lastVerifiedPayment?.provider.toLowerCase() === report.checkout.activeProvider.toLowerCase()
                )}
              </span>
            )}
          </div>
          <p className="mt-1 text-sm leading-relaxed text-slate-500">
            Verifies the order database, public catalog, order intake, and active payment-provider setup. This check never sends a charge or M-Pesa prompt.
          </p>
        </div>
        <Button type="button" variant="outline" onClick={() => void refresh()} disabled={loading} className="shrink-0 rounded-xl">
          <RefreshCw size={15} className={`mr-2 ${loading ? 'animate-spin' : ''}`} />
          {loading ? 'Checking…' : 'Check checkout'}
        </Button>
      </div>

      {loading && !report ? (
        <p className="mt-5 animate-pulse text-sm font-medium text-slate-500">Checking checkout and payment readiness…</p>
      ) : report?.checkout ? (
        <>
          <div className={`mt-5 rounded-2xl border p-4 ${readinessStyles(report.checkout.status)}`} aria-live="polite">
            <p className="text-sm font-bold">{report.checkout.summary}</p>
            <p className="mt-1 text-xs">Active provider: {report.checkout.activeProvider}</p>
            <p className="mt-1 text-[11px]">Checked {new Date(report.checkout.checkedAt).toLocaleString()}</p>
          </div>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {report.checkout.checks.map(check => (
              <div key={check.id} className={`rounded-xl border p-4 ${readinessStyles(check.status)}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold">{check.label}</h3>
                  <span className="text-[10px] font-black uppercase">
                    {check.status === 'ready' ? 'Passing' : check.status === 'blocked' ? 'Blocked' : 'Needs proof'}
                  </span>
                </div>
                <p className="mt-2 text-xs leading-relaxed">{check.detail}</p>
              </div>
            ))}
          </div>
          <p className="mt-4 rounded-xl border border-blue-100 bg-blue-50 p-3 text-[11px] leading-relaxed text-blue-900">
            {report.checkout.lastVerifiedPayment
              ? `Latest verified online payment: order #${report.checkout.lastVerifiedPayment.orderId}, ${report.checkout.lastVerifiedPayment.provider}, KES ${report.checkout.lastVerifiedPayment.amountKsh.toLocaleString('en-KE')} · ${new Date(report.checkout.lastVerifiedPayment.verifiedAt).toLocaleString()}.`
              : 'No verified online payment is recorded yet. A passing setup check confirms prerequisites, not a completed charge; the first successful payment will appear here.'}
          </p>
        </>
      ) : error ? (
        <p role="alert" className="mt-5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          Checkout readiness could not be checked: {error}
        </p>
      ) : null}
    </Card>

    <Card className="rounded-[2rem] border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Activity size={18} className="text-primary" aria-hidden="true" />
            <h2 className="text-lg font-black uppercase tracking-tight text-slate-900">Live connection checks</h2>
          </div>
          <p className="mt-1 text-sm leading-relaxed text-slate-500">
            Safe, read-only probes for the database and configured provider APIs. Secrets and provider response bodies are never shown.
          </p>
        </div>
        <Button type="button" variant="outline" onClick={() => void refresh()} disabled={loading} className="shrink-0 rounded-xl">
          <RefreshCw size={15} className={`mr-2 ${loading ? 'animate-spin' : ''}`} />
          {loading ? 'Checking…' : 'Check connections'}
        </Button>
      </div>

      {error && (
        <div role="alert" className="mt-5 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          <ShieldAlert size={17} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading && !report ? (
        <p className="mt-6 animate-pulse text-sm font-medium text-slate-500">Checking configured connections (maximum 8 seconds per provider)…</p>
      ) : report && (
        <>
          <p className="mt-5 text-xs text-slate-500">
            Last checked: {new Date(report.checkedAt).toLocaleString()}
          </p>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {report.checks.map(check => (
              <div key={check.id} className="rounded-xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900">{check.label}</h3>
                  <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-bold ${statusStyles(check.status)}`}>
                    <StatusIcon status={check.status} />
                    {STATUS_LABELS[check.status]}
                    {check.latencyMs !== null && ` · ${check.latencyMs} ms`}
                  </span>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-slate-600">{check.detail}</p>
              </div>
            ))}
          </div>
          <p className="mt-4 text-[11px] leading-relaxed text-slate-500">
            “Configured” means credentials or a selection exist, not that delivery is proven. Vercel Analytics is browser-side; verify ingestion and project setup in Vercel. This page never sends test payments, emails, or WhatsApp messages.
          </p>
        </>
      )}
    </Card>
    </>
  );
}
