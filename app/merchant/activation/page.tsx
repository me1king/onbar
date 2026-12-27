'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, ArrowLeft, CheckCircle2, Circle, Clock3, ExternalLink, LoaderCircle } from 'lucide-react';
import { marketSupabase } from '@/lib/marketSupabaseClient';

type Step = {
  id: 'approval' | 'product' | 'stock' | 'order' | 'payout';
  title: string;
  state: 'complete' | 'in_progress' | 'pending' | 'unavailable';
  detail: string;
  actionLabel: string | null;
  actionHref: string | null;
};

const stateLabels: Record<Step['state'], string> = {
  complete: 'Complete',
  in_progress: 'In progress',
  pending: 'To do',
  unavailable: 'Can’t verify'
};

function StepIcon({ state }: { state: Step['state'] }) {
  if (state === 'complete') return <CheckCircle2 className="h-6 w-6 text-emerald-600" aria-hidden="true" />;
  if (state === 'in_progress') return <Clock3 className="h-6 w-6 text-amber-600" aria-hidden="true" />;
  if (state === 'unavailable') return <AlertCircle className="h-6 w-6 text-rose-600" aria-hidden="true" />;
  return <Circle className="h-6 w-6 text-slate-400" aria-hidden="true" />;
}

export default function MerchantActivationPage() {
  const [steps, setSteps] = useState<Step[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const loadChecklist = useCallback(async (accessToken: string) => {
    const response = await fetch('/api/merchant/activation-checklist', {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store'
    });
    const result = await response.json() as { steps?: Step[]; error?: string };
    if (!response.ok || !result.steps) throw new Error(result.error || 'Could not load your activation checklist.');
    setSteps(result.steps);
  }, []);

  useEffect(() => {
    let active = true;
    async function initialize() {
      try {
        if (!marketSupabase) throw new Error('Merchant sign-in is not configured.');
        const { data: { session }, error: sessionError } = await marketSupabase.auth.getSession();
        if (sessionError) throw sessionError;
        if (!session?.access_token) throw new Error('Sign in with the account linked to your approved shop.');
        await loadChecklist(session.access_token);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not load your activation checklist.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void initialize();
    return () => { active = false; };
  }, [loadChecklist]);

  async function refresh() {
    if (!marketSupabase) return;
    setRefreshing(true);
    setError('');
    try {
      const { data: { session }, error: sessionError } = await marketSupabase.auth.getSession();
      if (sessionError) throw sessionError;
      if (!session?.access_token) throw new Error('Your sign-in session has expired. Sign in again.');
      await loadChecklist(session.access_token);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not refresh your activation checklist.');
    } finally {
      setRefreshing(false);
    }
  }

  const completed = steps.filter(step => step.state === 'complete').length;
  const progress = steps.length ? Math.round((completed / steps.length) * 100) : 0;

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8 text-slate-950 sm:px-8">
      <div className="mx-auto max-w-4xl space-y-6">
        <Link href="/merchant/dashboard" className="inline-flex items-center gap-2 text-sm font-semibold text-slate-600 hover:text-slate-950">
          <ArrowLeft size={16} aria-hidden="true" /> Merchant Studio
        </Link>
        <header className="rounded-3xl bg-slate-950 p-6 text-white sm:p-8">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-emerald-300">Merchant Activation</p>
          <h1 className="mt-3 text-3xl font-black tracking-tight sm:text-4xl">Your first milestones</h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-300">
            Track approval, a published product with live price and stock, your first order and payout confirmation. Progress comes from your shop records; unavailable data is never marked complete.
          </p>
          <div className="mt-6">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-300">
              <span>{completed} of {steps.length || 5} verifiable milestones complete</span>
              <span>{progress}%</span>
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/15">
              <div className="h-full rounded-full bg-emerald-400 transition-all" style={{ width: `${progress}%` }} />
            </div>
          </div>
        </header>

        {error && <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">{error}</div>}

        <section aria-label="Activation steps" className="space-y-3">
          {loading ? (
            <div className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
              <LoaderCircle className="h-5 w-5 animate-spin" aria-hidden="true" /> Loading shop records…
            </div>
          ) : steps.map(step => (
            <article key={step.id} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
              <div className="flex items-start gap-4">
                <StepIcon state={step.state} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-bold">{step.title}</h2>
                    <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${
                      step.state === 'complete' ? 'bg-emerald-100 text-emerald-800'
                        : step.state === 'unavailable' ? 'bg-rose-100 text-rose-800'
                          : step.state === 'in_progress' ? 'bg-amber-100 text-amber-900'
                            : 'bg-slate-100 text-slate-700'
                    }`}>{stateLabels[step.state]}</span>
                  </div>
                  <p className="mt-2 text-sm leading-6 text-slate-600">{step.detail}</p>
                  {step.actionLabel && step.actionHref && (
                    <Link href={step.actionHref} className="mt-4 inline-flex items-center gap-2 text-sm font-bold text-indigo-700 hover:text-indigo-950">
                      {step.actionLabel} <ExternalLink size={14} aria-hidden="true" />
                    </Link>
                  )}
                </div>
              </div>
            </article>
          ))}
        </section>

        <div className="flex justify-end">
          <button type="button" onClick={() => void refresh()} disabled={loading || refreshing}
            className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60">
            {refreshing ? 'Refreshing…' : 'Refresh checklist'}
          </button>
        </div>
      </div>
    </main>
  );
}
