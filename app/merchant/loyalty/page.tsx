'use client';

import Link from 'next/link';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { marketSupabase } from '@/lib/marketSupabaseClient';

type Program = {
  merchant_id: string;
  enabled: boolean;
  points_per_100_ksh: number;
  updated_at: string | null;
};
type Reward = {
  id: string;
  name: string;
  description: string;
  points_cost: number;
  cost_ksh: number;
  active: boolean;
};
type Entry = {
  id: string;
  customer_user_id: string;
  entry_type: 'manual_earn' | 'redemption';
  points_delta: number;
  source_reference: string | null;
  purchase_amount_ksh: number | string | null;
  points_per_100_ksh: number | null;
  reward_name_snapshot: string | null;
  redemption_code: string | null;
  redemption_status: 'pending' | 'fulfilled' | null;
  description: string;
  created_at: string;
  fulfilled_at: string | null;
};

const initialProgram: Program = { merchant_id: '', enabled: false, points_per_100_ksh: 10, updated_at: null };

export default function MerchantLoyaltyPage() {
  const [token, setToken] = useState('');
  const [program, setProgram] = useState<Program>(initialProgram);
  const [rewards, setRewards] = useState<Reward[]>([]);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [rewardName, setRewardName] = useState('');
  const [rewardDescription, setRewardDescription] = useState('');
  const [rewardCost, setRewardCost] = useState('100');
  const [rewardMerchantCost, setRewardMerchantCost] = useState('');
  const [customerUserId, setCustomerUserId] = useState('');
  const [sourceReference, setSourceReference] = useState('');
  const [purchaseAmountKsh, setPurchaseAmountKsh] = useState('');
  const [awardNote, setAwardNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async (accessToken: string) => {
    const response = await fetch('/api/merchant/loyalty', {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store'
    });
    const result = await response.json() as { program?: Program; rewards?: Reward[]; entries?: Entry[]; error?: string };
    if (!response.ok) throw new Error(result.error || 'Could not load merchant rewards.');
    setProgram(result.program || initialProgram);
    setRewards(result.rewards || []);
    setEntries(result.entries || []);
  }, []);

  useEffect(() => {
    let active = true;
    async function initialize() {
      try {
        if (!marketSupabase) throw new Error('Merchant Studio is not configured on this site.');
        const { data: { session } } = await marketSupabase.auth.getSession();
        if (!session?.access_token) throw new Error('Sign in with an approved merchant account to manage loyalty.');
        if (!active) return;
        setToken(session.access_token);
        await load(session.access_token);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not load merchant rewards.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void initialize();
    return () => { active = false; };
  }, [load]);

  async function send(path: string, method: 'PATCH' | 'POST', body: Record<string, unknown>) {
    if (!token) throw new Error('Sign in again to manage merchant rewards.');
    const response = await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body)
    });
    const result = await response.json() as { error?: string };
    if (!response.ok) throw new Error(result.error || 'The rewards action could not be completed.');
    await load(token);
    return result;
  }

  async function saveProgram(event: FormEvent) {
    event.preventDefault();
    setWorking(true);
    setError('');
    setMessage('');
    try {
      await send('/api/merchant/loyalty', 'PATCH', {
        enabled: program.enabled,
        pointsPer100Ksh: Number(program.points_per_100_ksh)
      });
      setMessage('Merchant rewards settings saved.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save rewards settings.');
    } finally {
      setWorking(false);
    }
  }

  async function createReward(event: FormEvent) {
    event.preventDefault();
    setWorking(true);
    setError('');
    setMessage('');
    try {
      await send('/api/merchant/loyalty', 'POST', {
        action: 'save-reward',
        name: rewardName,
        description: rewardDescription,
        pointsCost: Number(rewardCost),
        costKsh: Number(rewardMerchantCost)
      });
      setRewardName('');
      setRewardDescription('');
      setRewardCost('100');
      setRewardMerchantCost('');
      setMessage('Reward added to this merchant’s catalog.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save this reward.');
    } finally {
      setWorking(false);
    }
  }

  async function awardPoints(event: FormEvent) {
    event.preventDefault();
    setWorking(true);
    setError('');
    setMessage('');
    try {
      const result = await send('/api/merchant/loyalty', 'POST', {
        action: 'manual-award',
        customerUserId,
        sourceReference,
        purchaseAmountKsh: Number(purchaseAmountKsh),
        note: awardNote
      }) as { points_awarded?: number; already_processed?: boolean };
      setMessage(result.already_processed
        ? `This reference was already awarded (${Number(result.points_awarded || 0).toLocaleString()} points).`
        : `${Number(result.points_awarded || 0).toLocaleString()} merchant points awarded.`);
      setCustomerUserId('');
      setSourceReference('');
      setPurchaseAmountKsh('');
      setAwardNote('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not award points.');
    } finally {
      setWorking(false);
    }
  }

  async function performAction(body: Record<string, unknown>, successMessage: string) {
    setWorking(true);
    setError('');
    setMessage('');
    try {
      await send('/api/merchant/loyalty', 'POST', body);
      setMessage(successMessage);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not complete the rewards action.');
    } finally {
      setWorking(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#080c0b] px-4 py-8 text-white sm:px-7">
      <div className="mx-auto max-w-5xl space-y-6">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.25em] text-emerald-300">Merchant Studio</p>
            <h1 className="mt-2 text-3xl font-black tracking-tight">Loyalty & rewards</h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-white/60">
              A separate points program for your shop. Awards are manual and recorded against a verified order or receipt reference.
              No automatic completed-order awards are claimed or configured here.
            </p>
          </div>
          <Link href="/merchant/business" className="rounded-xl border border-white/15 px-4 py-3 text-sm font-bold hover:bg-white/5">Business account</Link>
        </header>

        {error && <p role="alert" className="rounded-xl border border-rose-300/20 bg-rose-400/10 p-4 text-sm text-rose-100">{error}</p>}
        {message && <p role="status" className="rounded-xl border border-emerald-300/20 bg-emerald-400/10 p-4 text-sm text-emerald-100">{message}</p>}
        {loading && <section className="rounded-2xl border border-white/10 bg-white/5 p-6 text-sm text-white/65">Loading merchant rewards…</section>}

        {!loading && token && (
          <>
            <form onSubmit={saveProgram} className="space-y-5 rounded-2xl border border-white/10 bg-white/5 p-5 sm:p-7">
              <div>
                <h2 className="text-xl font-black">Program opt-in and earn rule</h2>
                <p className="mt-1 text-sm text-white/55">Points are calculated as eligible KSh × points per KSh 100 ÷ 100, rounded down.</p>
              </div>
              <label className="flex items-center gap-3 text-sm font-semibold">
                <input type="checkbox" checked={program.enabled} onChange={event => setProgram(current => ({ ...current, enabled: event.target.checked }))} />
                Enable this merchant’s loyalty program
              </label>
              <label className="block max-w-xs text-sm font-semibold">
                Points per KSh 100
                <input
                  type="number"
                  min="1"
                  max="10000"
                  step="1"
                  value={program.points_per_100_ksh}
                  onChange={event => setProgram(current => ({ ...current, points_per_100_ksh: Number(event.target.value) }))}
                  className="mt-2 w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-white"
                  required
                />
              </label>
              <button disabled={working} className="rounded-xl bg-emerald-400 px-5 py-3 text-sm font-black text-[#08100c] disabled:opacity-50">
                {working ? 'Saving…' : 'Save program settings'}
              </button>
            </form>

            <section className="grid gap-6 lg:grid-cols-2">
              <form onSubmit={createReward} className="space-y-4 rounded-2xl border border-white/10 bg-white/5 p-5 sm:p-7">
                <div>
                  <h2 className="text-xl font-black">Create a reward</h2>
                  <p className="mt-1 text-sm text-white/55">Rewards and balances belong only to this merchant.</p>
                </div>
                <label className="block text-sm font-semibold">Reward name
                  <input value={rewardName} onChange={event => setRewardName(event.target.value)} maxLength={100} required className="mt-2 w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2" />
                </label>
                <label className="block text-sm font-semibold">Description
                  <textarea value={rewardDescription} onChange={event => setRewardDescription(event.target.value)} maxLength={500} rows={2} className="mt-2 w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2" />
                </label>
                <label className="block text-sm font-semibold">Points cost
                  <input type="number" min="1" max="1000000" step="1" value={rewardCost} onChange={event => setRewardCost(event.target.value)} required className="mt-2 w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2" />
                </label>
                <label className="block text-sm font-semibold">Actual merchant cost (KES)
                  <input type="number" min="0.01" max="1000000" step="0.01" value={rewardMerchantCost} onChange={event => setRewardMerchantCost(event.target.value)} required className="mt-2 w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2" />
                </label>
                {!program.updated_at && <p className="text-xs text-amber-200">Save program settings before adding rewards.</p>}
                <button disabled={working || !program.updated_at} className="rounded-xl bg-emerald-400 px-5 py-3 text-sm font-black text-[#08100c] disabled:opacity-50">Add reward</button>
              </form>

              <form onSubmit={awardPoints} className="space-y-4 rounded-2xl border border-white/10 bg-white/5 p-5 sm:p-7">
                <div>
                  <h2 className="text-xl font-black">Manually award a completed purchase</h2>
                  <p className="mt-1 text-sm leading-5 text-white/55">Confirm the transaction yourself. A merchant/reference pair can only be awarded once.</p>
                </div>
                <label className="block text-sm font-semibold">Customer profile ID
                  <input value={customerUserId} onChange={event => setCustomerUserId(event.target.value)} required className="mt-2 w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 font-mono text-xs" />
                </label>
                <label className="block text-sm font-semibold">Order or receipt reference
                  <input value={sourceReference} onChange={event => setSourceReference(event.target.value)} maxLength={100} required className="mt-2 w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2" />
                </label>
                <label className="block text-sm font-semibold">Eligible purchase amount (KSh)
                  <input type="number" min="0.01" max="10000000" step="0.01" value={purchaseAmountKsh} onChange={event => setPurchaseAmountKsh(event.target.value)} required className="mt-2 w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2" />
                </label>
                <label className="block text-sm font-semibold">Audit note
                  <input value={awardNote} onChange={event => setAwardNote(event.target.value)} minLength={3} maxLength={240} required className="mt-2 w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2" />
                </label>
                <button disabled={working || !program.enabled} className="rounded-xl bg-emerald-400 px-5 py-3 text-sm font-black text-[#08100c] disabled:opacity-50">
                  {program.enabled ? 'Record points award' : 'Enable program to award'}
                </button>
              </form>
            </section>

            <section className="space-y-4 rounded-2xl border border-white/10 bg-white/5 p-5 sm:p-7">
              <h2 className="text-xl font-black">Your reward catalog</h2>
              {!rewards.length && <p className="text-sm text-white/55">No rewards yet. Add one above.</p>}
              <div className="grid gap-3 sm:grid-cols-2">
                {rewards.map(reward => (
                  <article key={reward.id} className="flex items-start justify-between gap-3 rounded-xl border border-white/10 bg-black/20 p-4">
                    <div>
                      <h3 className="font-bold">{reward.name}</h3>
                      {reward.description && <p className="mt-1 text-sm text-white/55">{reward.description}</p>}
                      <p className="mt-2 text-xs font-bold text-emerald-300">{Number(reward.points_cost).toLocaleString()} points · recorded cost KES {Number(reward.cost_ksh).toLocaleString()} · {reward.active ? 'Active' : 'Inactive'}</p>
                    </div>
                    {reward.active && <button type="button" disabled={working} onClick={() => void performAction({ action: 'deactivate-reward', rewardId: reward.id }, 'Reward deactivated.')} className="text-xs font-bold text-white/55 underline">Deactivate</button>}
                  </article>
                ))}
              </div>
            </section>

            <section className="space-y-4 rounded-2xl border border-white/10 bg-white/5 p-5 sm:p-7">
              <div>
                <h2 className="text-xl font-black">Auditable points and redemptions</h2>
                <p className="mt-1 text-sm text-white/55">Recent activity for this merchant only. Redeemed points are debited atomically.</p>
              </div>
              {!entries.length && <p className="text-sm text-white/55">No activity recorded yet.</p>}
              <div className="space-y-3">
                {entries.map(entry => (
                  <article key={entry.id} className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-white/10 bg-black/20 p-4">
                    <div className="min-w-[220px]">
                      <p className="font-bold">{entry.entry_type === 'manual_earn' ? 'Manual points award' : entry.reward_name_snapshot || 'Reward redemption'}</p>
                      <p className="mt-1 break-all text-xs text-white/55">Customer {entry.customer_user_id} · {entry.source_reference || entry.redemption_code || entry.description}</p>
                      {entry.entry_type === 'manual_earn' && <p className="mt-1 text-xs text-white/45">Eligible KSh {Number(entry.purchase_amount_ksh).toLocaleString()} × {Number(entry.points_per_100_ksh).toLocaleString()} pts / KSh 100</p>}
                      {entry.entry_type === 'manual_earn' && <p className="mt-1 text-xs text-white/45">Audit note: {entry.description}</p>}
                      <p className="mt-1 text-xs text-white/40">{new Date(entry.created_at).toLocaleString()}</p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className={entry.points_delta > 0 ? 'font-black text-emerald-300' : 'font-black text-amber-200'}>
                        {entry.points_delta > 0 ? '+' : ''}{Number(entry.points_delta).toLocaleString()} pts
                      </span>
                      {entry.redemption_status === 'pending' && (
                        <button type="button" disabled={working} onClick={() => void performAction({ action: 'fulfill-redemption', entryId: entry.id }, 'Redemption marked fulfilled.')} className="rounded-lg border border-emerald-300/30 px-3 py-2 text-xs font-bold text-emerald-200 disabled:opacity-50">
                          Mark fulfilled
                        </button>
                      )}
                      {entry.redemption_status === 'fulfilled' && <span className="text-xs font-bold text-emerald-300">Fulfilled</span>}
                    </div>
                  </article>
                ))}
              </div>
            </section>
          </>
        )}
      </div>
    </main>
  );
}
