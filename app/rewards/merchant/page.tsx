'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabaseClient';

type Reward = { id: string; name: string; description: string; points_cost: number };
type Program = {
  merchant_id: string;
  enabled: boolean;
  points_per_100_ksh: number;
  birthday_enabled: boolean;
  milestone_enabled: boolean;
  referral_enabled: boolean;
  preferences: {
    birthday: boolean;
    milestone: boolean;
    referral: boolean;
    referralCode: string | null;
  };
  balance: number;
  merchant: { id: string; name: string; slug: string };
  rewards: Reward[];
};
type Entry = {
  id: string;
  merchant_id: string;
  entry_type: string;
  points_delta: number;
  source_reference: string | null;
  purchase_amount_ksh: number | string | null;
  points_per_100_ksh: number | null;
  reward_name_snapshot: string | null;
  redemption_code: string | null;
  redemption_status: string | null;
  description: string;
  created_at: string;
};

export default function MerchantRewardsPage() {
  const router = useRouter();
  const [accessToken, setAccessToken] = useState('');
  const [profileId, setProfileId] = useState('');
  const [programs, setPrograms] = useState<Program[]>([]);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(true);
  const [workingReward, setWorkingReward] = useState('');
  const [referralCodes, setReferralCodes] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async (token: string) => {
    const response = await fetch('/api/member/merchant-rewards', {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store'
    });
    const result = await response.json() as { programs?: Program[]; entries?: Entry[]; error?: string };
    if (!response.ok) throw new Error(result.error || 'Could not load merchant rewards.');
    setPrograms(result.programs || []);
    setEntries(result.entries || []);
  }, []);

  useEffect(() => {
    let active = true;
    async function initialize() {
      if (!supabase) {
        setError('Rewards are not available right now.');
        setLoading(false);
        return;
      }
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) {
        router.push('/auth?mode=signin');
        return;
      }
      if (!active) return;
      setAccessToken(session.access_token);
      setProfileId(session.user.id);
      try {
        await load(session.access_token);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not load merchant rewards.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void initialize();
    return () => { active = false; };
  }, [load, router]);

  async function redeem(merchantId: string, reward: Reward) {
    setWorkingReward(`${merchantId}:${reward.id}`);
    setError('');
    setMessage('');
    try {
      const requestKey = crypto.randomUUID();
      const response = await fetch('/api/member/merchant-rewards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ merchantId, rewardId: reward.id, requestKey })
      });
      const result = await response.json() as { redemption_code?: string; error?: string };
      if (!response.ok) throw new Error(result.error || 'Could not redeem this merchant reward.');
      setMessage(`Reward reserved. Show redemption code ${result.redemption_code} to the merchant; it is not fulfilled until they verify it.`);
      await load(accessToken);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not redeem this merchant reward.');
    } finally {
      setWorkingReward('');
    }
  }

  async function savePreferences(program: Program) {
    setWorkingReward(`preferences:${program.merchant_id}`);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/member/merchant-rewards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({
          action: 'save-preferences',
          merchantId: program.merchant_id,
          birthday: program.preferences.birthday,
          milestone: program.preferences.milestone,
          referral: program.preferences.referral
        })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Could not save your merchant reward preferences.');
      await load(accessToken);
      setMessage(`Your reward preferences for ${program.merchant.name} were saved.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save your merchant reward preferences.');
    } finally {
      setWorkingReward('');
    }
  }

  async function acceptReferral(program: Program) {
    setWorkingReward(`referral:${program.merchant_id}`);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/member/merchant-rewards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({
          action: 'accept-referral',
          merchantId: program.merchant_id,
          referralCode: referralCodes[program.merchant_id] || ''
        })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Could not accept this referral.');
      setReferralCodes(current => ({ ...current, [program.merchant_id]: '' }));
      await load(accessToken);
      setMessage(`Referral accepted for ${program.merchant.name}. Rewards qualify after your first verified delivery.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not accept this referral.');
    } finally {
      setWorkingReward('');
    }
  }

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 text-slate-900 sm:px-6">
      <div className="mx-auto max-w-5xl space-y-6">
        <Link href="/rewards" className="text-sm font-bold text-emerald-800 underline">Back to platform rewards</Link>
        <header className="rounded-3xl bg-[#09120f] p-6 text-white sm:p-8">
          <p className="text-xs font-black uppercase tracking-[0.25em] text-emerald-300">Independent shop programs</p>
          <h1 className="mt-2 text-3xl font-black">Merchant rewards</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-white/65">
            These points are earned and spent separately at each opted-in merchant. They never change your platform loyalty balance.
          </p>
          <p className="mt-4 break-all text-xs text-white/45">Your profile ID for a merchant to record a verified manual award: {profileId}</p>
        </header>

        {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm font-semibold text-rose-700">{error}</p>}
        {message && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-semibold text-emerald-800">{message}</p>}
        {loading && <section className="rounded-2xl border bg-white p-6 text-sm text-slate-500">Loading merchant reward programs…</section>}
        {!loading && !programs.length && <section className="rounded-2xl border bg-white p-6 text-sm text-slate-600">No merchant programs or reward history are available for your account yet.</section>}

        {programs.map(program => (
          <section key={program.merchant_id} className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
            <header className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 className="text-2xl font-black">{program.merchant.name}</h2>
                <Link href={`/market/store/${encodeURIComponent(program.merchant.slug)}`} className="mt-1 inline-block text-sm font-semibold text-emerald-800 underline">Visit merchant</Link>
                {program.enabled && <p className="mt-2 text-sm text-slate-500">Earn {Number(program.points_per_100_ksh).toLocaleString()} points per KSh 100 on manually confirmed purchases.</p>}
              </div>
              <div className="rounded-xl bg-emerald-50 px-4 py-3 text-right">
                <p className="text-xs font-bold uppercase tracking-wider text-emerald-800">Merchant points</p>
                <p className="text-2xl font-black text-emerald-950">{Number(program.balance).toLocaleString()}</p>
              </div>
            </header>
            {!program.enabled && <p className="text-sm text-slate-500">This shop’s program is currently paused. Your existing points and history remain visible.</p>}
            {program.enabled && (
              <section className="space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div>
                  <h3 className="font-black">Optional bonus preferences</h3>
                  <p className="mt-1 text-xs leading-5 text-slate-600">Choose separately for each shop. You can change or withdraw consent at any time. Bonuses require a verified delivered order and available margin.</p>
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  {program.birthday_enabled && (
                    <label className="flex items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={program.preferences.birthday}
                        onChange={event => setPrograms(current => current.map(item => item.merchant_id === program.merchant_id
                          ? { ...item, preferences: { ...item.preferences, birthday: event.target.checked } }
                          : item))}
                      />
                      Birthday bonuses
                    </label>
                  )}
                  {program.milestone_enabled && (
                    <label className="flex items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={program.preferences.milestone}
                        onChange={event => setPrograms(current => current.map(item => item.merchant_id === program.merchant_id
                          ? { ...item, preferences: { ...item.preferences, milestone: event.target.checked } }
                          : item))}
                      />
                      Purchase milestone bonuses
                    </label>
                  )}
                  {program.referral_enabled && (
                    <label className="flex items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={program.preferences.referral}
                        onChange={event => setPrograms(current => current.map(item => item.merchant_id === program.merchant_id
                          ? { ...item, preferences: { ...item.preferences, referral: event.target.checked } }
                          : item))}
                      />
                      Referral rewards
                    </label>
                  )}
                </div>
                {(program.birthday_enabled || program.milestone_enabled || program.referral_enabled) && (
                  <button
                    type="button"
                    disabled={workingReward !== ''}
                    onClick={() => void savePreferences(program)}
                    className="rounded-lg border border-emerald-700 px-4 py-2 text-sm font-bold text-emerald-800 disabled:opacity-50"
                  >
                    {workingReward === `preferences:${program.merchant_id}` ? 'Saving…' : 'Save bonus preferences'}
                  </button>
                )}
                {program.referral_enabled && program.preferences.referral && (
                  <div className="grid gap-3 border-t border-slate-200 pt-4 sm:grid-cols-2">
                    <div className="rounded-lg bg-white p-3">
                      <p className="text-xs font-bold uppercase text-slate-500">Your referral code</p>
                      <p className="mt-1 break-all font-mono text-lg font-black">{program.preferences.referralCode || 'Save your referral opt-in to create a code.'}</p>
                    </div>
                    <form onSubmit={event => { event.preventDefault(); void acceptReferral(program); }} className="flex flex-col gap-2">
                      <label className="text-xs font-bold text-slate-600">Use a friend’s code
                        <input
                          value={referralCodes[program.merchant_id] || ''}
                          onChange={event => setReferralCodes(current => ({ ...current, [program.merchant_id]: event.target.value.toUpperCase() }))}
                          maxLength={12}
                          minLength={12}
                          pattern="[A-Z0-9]{12}"
                          autoComplete="off"
                          className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                          required
                        />
                      </label>
                      <button type="submit" disabled={workingReward !== ''} className="self-start rounded-lg bg-emerald-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
                        {workingReward === `referral:${program.merchant_id}` ? 'Applying…' : 'Accept referral'}
                      </button>
                    </form>
                  </div>
                )}
              </section>
            )}
            {program.enabled && (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {program.rewards.map(reward => {
                  const affordable = program.balance >= Number(reward.points_cost);
                  const actionKey = `${program.merchant_id}:${reward.id}`;
                  return (
                    <article key={reward.id} className="flex flex-col rounded-xl border border-slate-200 p-4">
                      <h3 className="font-black">{reward.name}</h3>
                      {reward.description && <p className="mt-1 text-sm text-slate-500">{reward.description}</p>}
                      <p className="mt-auto pt-4 text-sm font-bold">{Number(reward.points_cost).toLocaleString()} points</p>
                      <button
                        type="button"
                        disabled={!affordable || workingReward !== ''}
                        onClick={() => void redeem(program.merchant_id, reward)}
                        className="mt-3 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {workingReward === actionKey ? 'Redeeming…' : affordable ? 'Redeem' : 'Not enough points'}
                      </button>
                    </article>
                  );
                })}
                {!program.rewards.length && <p className="text-sm text-slate-500">This merchant has not published rewards yet.</p>}
              </div>
            )}
          </section>
        ))}

        {!!entries.length && (
          <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 sm:p-7">
            <h2 className="text-xl font-black">Merchant rewards history</h2>
            {entries.map(entry => {
              const merchantName = programs.find(program => program.merchant_id === entry.merchant_id)?.merchant.name || 'Merchant';
              return (
                <article key={entry.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 py-3">
                  <div>
                    <p className="font-bold">{merchantName} · {entry.reward_name_snapshot || entry.description}</p>
                    <p className="text-xs text-slate-500">{entry.source_reference || entry.redemption_code || new Date(entry.created_at).toLocaleString()}</p>
                    {entry.entry_type === 'manual_earn' && <p className="mt-1 text-xs text-slate-500">Eligible purchase KSh {Number(entry.purchase_amount_ksh).toLocaleString()} at {Number(entry.points_per_100_ksh).toLocaleString()} points per KSh 100</p>}
                    {entry.redemption_status === 'pending' && <p className="mt-1 text-xs font-bold text-amber-700">Awaiting merchant fulfillment</p>}
                    {entry.redemption_status === 'fulfilled' && <p className="mt-1 text-xs font-bold text-emerald-700">Fulfilled by merchant</p>}
                  </div>
                  <span className={entry.points_delta > 0 ? 'font-black text-emerald-700' : 'font-black text-slate-700'}>
                    {entry.points_delta > 0 ? '+' : ''}{Number(entry.points_delta).toLocaleString()} pts
                  </span>
                </article>
              );
            })}
          </section>
        )}
      </div>
    </main>
  );
}
