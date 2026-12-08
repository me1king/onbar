'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { supabase } from '@/lib/supabaseClient';

type Location = { id: string; businessName: string; role: 'owner' | 'manager' | 'cashier' };
type StaffMember = {
  id: string;
  email: string;
  role: 'owner' | 'manager' | 'cashier';
  status: 'active' | 'revoked';
  pinConfigured: boolean;
};
type StaffWorkspace = {
  application?: { id: string; businessName: string; status: string };
  role?: 'owner' | 'manager' | 'cashier';
  members?: StaffMember[];
  pinConfigured?: boolean;
  error?: string;
};

export default function MerchantTeamPage() {
  const [token, setToken] = useState('');
  const [locations, setLocations] = useState<Location[]>([]);
  const [applicationId, setApplicationId] = useState('');
  const [role, setRole] = useState<'owner' | 'manager' | 'cashier' | null>(null);
  const [members, setMembers] = useState<StaffMember[]>([]);
  const [pinConfigured, setPinConfigured] = useState(false);
  const [email, setEmail] = useState('');
  const [newRole, setNewRole] = useState<'manager' | 'cashier'>('cashier');
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const request = useCallback(async (path: string, method = 'GET', body?: Record<string, unknown>) => {
    if (!token) throw new Error('Sign in to manage merchant staff.');
    const response = await fetch(path, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      cache: 'no-store'
    });
    const result = await response.json() as StaffWorkspace & { error?: string; locations?: Location[] };
    if (!response.ok) throw new Error(result.error || 'The staff request could not be completed.');
    return result;
  }, [token]);

  const loadWorkspace = useCallback(async (id: string) => {
    const result = await request(`/api/merchant/staff?applicationId=${encodeURIComponent(id)}`);
    setRole(result.role || null);
    setMembers(result.members || []);
    setPinConfigured(result.pinConfigured === true);
  }, [request]);

  const loadLocations = useCallback(async () => {
    const result = await request('/api/merchant/staff');
    const available = result.locations || [];
    setLocations(available);
    const nextId = available.some(location => location.id === applicationId)
      ? applicationId
      : available[0]?.id || '';
    setApplicationId(nextId);
    if (nextId) await loadWorkspace(nextId);
    else {
      setRole(null);
      setMembers([]);
      setPinConfigured(false);
    }
  }, [applicationId, loadWorkspace, request]);

  useEffect(() => {
    let active = true;
    async function initialize() {
      try {
        if (!supabase) throw new Error('Merchant sign-in is not configured.');
        const { data: { session }, error: sessionError } = await supabase.auth.getSession();
        if (sessionError) throw sessionError;
        if (!session?.access_token) throw new Error('Sign in with your verified OnBar account to manage staff.');
        if (active) setToken(session.access_token);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Staff workspace could not be loaded.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void initialize();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!token) return;
    setLoading(true);
    void loadLocations()
      .catch(cause => setError(cause instanceof Error ? cause.message : 'Staff workspace could not be loaded.'))
      .finally(() => setLoading(false));
  }, [loadLocations, token]);

  async function submit(action: string, body: Record<string, unknown>, success: string) {
    if (!applicationId) return;
    setWorking(true);
    setError('');
    setMessage('');
    try {
      await request('/api/merchant/staff', 'POST', { applicationId, action, ...body });
      await loadWorkspace(applicationId);
      await loadLocations();
      setMessage(success);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The staff update could not be saved.');
    } finally {
      setWorking(false);
    }
  }

  async function addStaff(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await submit('add', { email, role: newRole }, 'Staff access added. They must sign in using this verified email and set their own PIN.');
    setEmail('');
  }

  async function setPin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await submit('set-pin', { currentPin: currentPin || null, pin: newPin }, 'Your staff PIN was saved.');
    setCurrentPin('');
    setNewPin('');
  }

  return (
    <main className="min-h-screen bg-slate-950 px-4 py-10 text-white sm:px-7">
      <div className="mx-auto max-w-4xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.2em] text-amber-400">OnBar Merchant</p>
            <h1 className="mt-2 text-3xl font-black">Team access</h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-300">Assign access by approved location. Every staff member must use their own verified OnBar account; do not share the owner login.</p>
          </div>
          <Link href="/merchant/business" className="rounded-xl border border-white/15 px-4 py-2 text-sm font-bold hover:bg-white/5">Business locations</Link>
        </header>

        {(error || message) && <p role={error ? 'alert' : 'status'} className={`rounded-xl p-4 text-sm ${error ? 'bg-rose-950 text-rose-200' : 'bg-emerald-950 text-emerald-200'}`}>{error || message}</p>}

        {loading ? (
          <div className="rounded-2xl border border-white/10 bg-white/5 p-8 text-center text-sm text-zinc-300">Loading team access…</div>
        ) : !locations.length ? (
          <div className="rounded-2xl border border-amber-400/20 bg-amber-400/5 p-6 text-sm leading-6 text-amber-100">No approved location is linked to this account. The owner must open this page after their merchant account is approved, or the owner must add your verified account email to a location.</div>
        ) : (
          <>
            <label className="block text-xs font-bold uppercase tracking-wide text-zinc-300">Business location
              <select value={applicationId} onChange={event => {
                const id = event.target.value;
                setApplicationId(id);
                setLoading(true);
                void loadWorkspace(id).catch(cause => setError(cause instanceof Error ? cause.message : 'Could not load this location.')).finally(() => setLoading(false));
              }} className="mt-2 h-12 w-full rounded-xl border border-white/15 bg-zinc-900 px-3 text-sm text-white">
                {locations.map(location => <option key={location.id} value={location.id}>{location.businessName} · {location.role}</option>)}
              </select>
            </label>

            {role === 'owner' ? (
              <section className="space-y-5 rounded-2xl border border-white/10 bg-white/5 p-5 sm:p-7">
                <div>
                  <h2 className="text-xl font-black">Add an employee</h2>
                  <p className="mt-1 text-sm leading-6 text-zinc-300">Use the email on the employee’s own verified OnBar account. Access is limited to this location. Manager can update operations; cashier can process permitted fulfillment actions.</p>
                </div>
                <form onSubmit={addStaff} className="grid gap-3 sm:grid-cols-[1fr_auto_auto]">
                  <Input required type="email" maxLength={254} value={email} onChange={event => setEmail(event.target.value)} placeholder="employee@example.com" className="h-12 border-white/15 bg-zinc-900 text-white" />
                  <select value={newRole} onChange={event => setNewRole(event.target.value as 'manager' | 'cashier')} className="h-12 rounded-xl border border-white/15 bg-zinc-900 px-3 text-sm text-white">
                    <option value="cashier">Cashier</option><option value="manager">Manager</option>
                  </select>
                  <Button type="submit" disabled={working || !email.trim()} className="h-12 rounded-xl font-black">Add staff</Button>
                </form>
                <div className="divide-y divide-white/10 rounded-xl border border-white/10">
                  {members.map(member => <article key={member.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                    <div className="min-w-0">
                      <p className="break-all font-bold">{member.email}</p>
                      <p className="mt-1 text-xs text-zinc-400">{member.role} · {member.status} · {member.pinConfigured ? 'PIN configured' : 'PIN not configured'}</p>
                    </div>
                    {member.role !== 'owner' && member.status === 'active' && <div className="flex gap-2">
                      <select aria-label={`Role for ${member.email}`} value={member.role} disabled={working} onChange={event => void submit('set-role', { membershipId: member.id, role: event.target.value }, 'Staff role updated.')} className="h-10 rounded-lg border border-white/15 bg-zinc-900 px-2 text-xs">
                        <option value="cashier">Cashier</option><option value="manager">Manager</option>
                      </select>
                      {member.pinConfigured && <Button type="button" variant="outline" disabled={working} onClick={() => void submit('reset-pin', { membershipId: member.id }, 'Staff PIN reset. The employee must set a new PIN.')} className="h-10 rounded-lg border-amber-400/30 text-amber-200">Reset PIN</Button>}
                      <Button type="button" variant="outline" disabled={working} onClick={() => void submit('revoke', { membershipId: member.id }, 'Staff access revoked.')} className="h-10 rounded-lg border-rose-400/30 text-rose-200">Revoke</Button>
                    </div>}
                  </article>)}
                  {!members.length && <p className="p-4 text-sm text-zinc-400">No staff members are assigned to this location yet.</p>}
                </div>
              </section>
            ) : role === 'manager' || role === 'cashier' ? (
              <section className="space-y-4 rounded-2xl border border-white/10 bg-white/5 p-5 sm:p-7">
                <div>
                  <h2 className="text-xl font-black">Your {role} access</h2>
                  <p className="mt-1 text-sm leading-6 text-zinc-300">PINs are stored as salted password hashes and are rate-limited. Your verified account remains your identity; the PIN is an additional terminal check.</p>
                </div>
                <form onSubmit={setPin} className="grid gap-3 sm:grid-cols-3">
                  {pinConfigured && <Input required type="password" autoComplete="off" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={currentPin} onChange={event => setCurrentPin(event.target.value)} placeholder="Current 6-digit PIN" aria-label="Current PIN" className="h-12 border-white/15 bg-zinc-900 text-white" />}
                  <Input required type="password" autoComplete="off" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={newPin} onChange={event => setNewPin(event.target.value)} placeholder="New 6-digit PIN" aria-label="New PIN" className="h-12 border-white/15 bg-zinc-900 text-white" />
                  <Button type="submit" disabled={working || newPin.length !== 6 || (pinConfigured && currentPin.length !== 6)} className="h-12 rounded-xl font-black">{pinConfigured ? 'Change PIN' : 'Set PIN'}</Button>
                </form>
              </section>
            ) : (
              <p className="rounded-xl border border-rose-400/20 bg-rose-400/5 p-4 text-sm text-rose-100">This account has no active staff role for the selected location.</p>
            )}
          </>
        )}
      </div>
    </main>
  );
}
