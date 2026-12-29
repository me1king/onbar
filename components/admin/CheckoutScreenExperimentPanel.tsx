'use client';

import { useCallback, useEffect, useState } from 'react';
import { Activity, ExternalLink, LoaderCircle, Pause, Play, RefreshCw, Store } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import Link from 'next/link';
import {
  CHECKOUT_SCREEN_ROLLOUT_OPTIONS,
  type CheckoutScreenExperimentConfig,
  type CheckoutScreenMode
} from '@/lib/checkoutScreenExperiment';

type VariantMetrics = {
  visitors: number;
  orders: number;
  conversions: number;
  conversionRate: number;
  revenue: number;
  totalCollected: number;
  deliveryFees: number;
  averageOrderValue: number;
  revenuePerVisitor: number;
  frictionVisitors: number;
  frictionRate: number;
  frictionEvents: number;
};

const formatKes = (amount: number) => new Intl.NumberFormat('en-KE', {
  style: 'currency',
  currency: 'KES',
  maximumFractionDigits: 0
}).format(amount);

type ExperimentData = {
  experiment: CheckoutScreenExperimentConfig;
  metrics: { A: VariantMetrics; B: VariantMetrics };
};

export default function CheckoutScreenExperimentPanel() {
  const [data, setData] = useState<ExperimentData | null>(null);
  const [mode, setMode] = useState<CheckoutScreenMode>('current');
  const [rolloutPercent, setRolloutPercent] = useState<number>(5);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/admin/checkout-screen-experiment', { cache: 'no-store' });
      const result = await response.json() as ExperimentData & { error?: string };
      if (!response.ok || !result.experiment || !result.metrics) {
        throw new Error(result.error || 'Checkout experiment data could not be loaded.');
      }
      setData(result);
      setMode(result.experiment.mode);
      setRolloutPercent(result.experiment.rolloutPercent);
    } catch (cause) {
      console.error('[CheckoutExperiment] Admin load failed:', cause);
      setError(cause instanceof Error ? cause.message : 'Checkout experiment data could not be loaded.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (mode !== 'test') return;
    const interval = window.setInterval(() => { void load(true); }, 15000);
    return () => window.clearInterval(interval);
  }, [load, mode]);

  async function save(nextMode: CheckoutScreenMode) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/admin/checkout-screen-experiment', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: nextMode, rolloutPercent })
      });
      const result = await response.json() as { experiment?: CheckoutScreenExperimentConfig; error?: string };
      if (!response.ok || !result.experiment) {
        throw new Error(result.error || 'Checkout experiment settings could not be saved.');
      }
      setMode(result.experiment.mode);
      setData(previous => previous ? { ...previous, experiment: result.experiment as CheckoutScreenExperimentConfig } : previous);
      setNotice(nextMode === 'test'
        ? `A/B test started for ${rolloutPercent}% of analytics-consented checkout visitors.`
        : nextMode === 'new'
          ? 'The new checkout screen is now selected for everyone.'
          : 'The current checkout screen is now selected for everyone.');
      await load(true);
    } catch (cause) {
      console.error('[CheckoutExperiment] Admin save failed:', cause);
      setError(cause instanceof Error ? cause.message : 'Checkout experiment settings could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="space-y-6 rounded-2xl p-5 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="flex items-center gap-2 text-xs font-black uppercase tracking-widest text-primary"><Activity size={15} /> Live checkout screen test</p>
          <h2 className="mt-2 text-2xl font-black">Compare both checkout screens</h2>
          <p className="mt-1 max-w-3xl text-sm leading-6 text-slate-600">A is the existing checkout. B adds a free-delivery progress bar and a same-product Buy 2, Get 1 offer alongside the new layout. Compare confirmed revenue as well as conversion; test traffic is split evenly inside your rollout cap.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" className="rounded-xl" onClick={() => void load()} disabled={loading || busy}>
            <RefreshCw size={15} className={`mr-2 ${loading ? 'animate-spin' : ''}`} /> Refresh results
          </Button>
          <Button asChild variant="outline" className="rounded-xl">
            <Link href="/checkout" target="_blank" rel="noopener noreferrer">
              <ExternalLink size={15} className="mr-2" /> Open live checkout
            </Link>
          </Button>
        </div>
      </div>

      {error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">{error}</div>}
      {notice && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{notice}</div>}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(300px,0.8fr)]">
        <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
          <div>
            <label htmlFor="checkout-experiment-mode" className="block text-sm font-bold">Screen to serve</label>
            <select
              id="checkout-experiment-mode"
              value={mode}
              onChange={event => setMode(event.target.value as CheckoutScreenMode)}
              className="mt-2 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3"
              disabled={busy}
            >
              <option value="current">A — current checkout for everyone</option>
              <option value="test">A/B test — split a small group between A and B</option>
              <option value="new">B — new checkout for everyone</option>
            </select>
          </div>
          <div>
            <label htmlFor="checkout-experiment-rollout" className="block text-sm font-bold">Maximum share included in the test</label>
            <select
              id="checkout-experiment-rollout"
              value={rolloutPercent}
              onChange={event => setRolloutPercent(Number(event.target.value))}
              className="mt-2 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3"
              disabled={busy || mode !== 'test'}
            >
              {CHECKOUT_SCREEN_ROLLOUT_OPTIONS.map(percent => <option key={percent} value={percent}>{percent}% of eligible visitors</option>)}
            </select>
            <p className="mt-2 text-xs leading-5 text-slate-500">At 1%, about half see each screen. Assignment stays consistent during a test. Changing the rollout while a test is active starts a fresh test and resets its results. Visitors without analytics consent keep seeing A and aren&apos;t measured.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" className="rounded-xl" onClick={() => void save(mode)} disabled={busy || loading}>
              {busy ? <LoaderCircle size={15} className="mr-2 animate-spin" /> : mode === 'test' ? <Play size={15} className="mr-2" /> : <Store size={15} className="mr-2" />}
              {mode === 'test' ? 'Start / update test' : mode === 'new' ? 'Serve new screen' : 'Serve current screen'}
            </Button>
            {data?.experiment.mode === 'test' && mode === 'test' && (
              <Button type="button" variant="outline" className="rounded-xl" onClick={() => { setMode('current'); void save('current'); }} disabled={busy}>
                <Pause size={15} className="mr-2" /> Stop test · keep current
              </Button>
            )}
          </div>
        </div>

        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-black">Results{data?.experiment.mode === 'test' ? ' · live' : ' · latest test'}</h3>
            {data?.experiment.startedAt && <span className="text-xs text-slate-500">Since {new Date(data.experiment.startedAt).toLocaleString()}</span>}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {(['A', 'B'] as const).map(variant => {
              const metrics = data?.metrics[variant];
              return (
                <div className="rounded-xl border border-slate-200 p-4" key={variant}>
                  <p className="text-xs font-black uppercase tracking-widest text-slate-500">{variant} · {variant === 'A' ? 'Current' : 'New + offers'}</p>
                  <p className="mt-3 text-2xl font-black">{((metrics?.conversionRate || 0) * 100).toFixed(1)}%</p>
                  <p className="text-xs text-slate-500">Paid orders · {metrics?.conversions || 0} / {metrics?.visitors || 0} visitors</p>
                  <div className="mt-3 space-y-1 border-t border-slate-100 pt-3 text-xs text-slate-600">
                    <p>{metrics?.orders || 0} orders submitted</p>
                    <p className="font-bold text-slate-800">{formatKes(metrics?.revenue || 0)} merchandise revenue · delivery excluded</p>
                    <p>{formatKes(metrics?.totalCollected || 0)} total collected</p>
                    <p>{formatKes(metrics?.deliveryFees || 0)} delivery fees collected</p>
                    <p>{formatKes(metrics?.averageOrderValue || 0)} average merchandise order</p>
                    <p>{formatKes(metrics?.revenuePerVisitor || 0)} merchandise revenue per visitor</p>
                    <p>{((metrics?.frictionRate || 0) * 100).toFixed(1)}% hit a tracked checkout error</p>
                    <p>{metrics?.frictionEvents || 0} validation/payment friction events</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <p className="text-xs leading-5 text-slate-500">Conversion counts paid/confirmed orders, not just tapping the order button. Friction counts validation, delivery-location, and payment/submission errors. These are directional results—not a claim of statistical significance; compare after each screen has enough visitors.</p>
      <p className="text-xs leading-5 text-slate-500">Open the live checkout in this browser after adding an item to your cart. It uses the saved traffic mode and real checkout/payment flow.</p>
      {loading && <p className="flex items-center gap-2 text-xs text-slate-500" role="status"><LoaderCircle size={14} className="animate-spin" /> Loading current results…</p>}
    </Card>
  );
}
