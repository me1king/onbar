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
type StaffAuditEvent = {
  id: number;
  event_type: string;
  actor: string;
  details: Record<string, unknown> | null;
  created_at: string;
};
type StaffWorkspace = {
  application?: { id: string; businessName: string; status: string };
  role?: 'owner' | 'manager' | 'cashier';
  members?: StaffMember[];
  auditEvents?: StaffAuditEvent[];
  pinConfigured?: boolean;
  error?: string;
};

export default function MerchantTeamPage() {
  const [token, setToken] = useState('');
  const [locations, setLocations] = useState<Location[]>([]);
  const [applicationId, setApplicationId] = useState('');
  const [role, setRole] = useState<'owner' | 'manager' | 'cashier' | null>(null);
  const [members, setMembers] = useState<StaffMember[]>([]);
  const [auditEvents, setAuditEvents] = useState<StaffAuditEvent[]>([]);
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
    setAuditEvents(result.auditEvents || []);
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
      setAuditEvents([]);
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
    <main className="min-h-screen bg-slate-50 px-4 py-10 text-slate-900 sm:px-7">
      <div className="mx-auto max-w-4xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.2em] text-amber-700">OnBar Merchant</p>
            <h1 className="mt-2 text-3xl font-black">Team access</h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">Add each employee to the right location and role. Staff use their own verified OnBar account; never share the owner login.</p>
          </div>
          <Link href="/merchant/business" className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-bold shadow-sm hover:bg-slate-100">Business locations</Link>
        </header>

        {(error || message) && <p role={error ? 'alert' : 'status'} className={`rounded-xl border p-4 text-sm ${error ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>{error || message}</p>}

        {loading ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600 shadow-sm">Loading team access…</div>
        ) : !locations.length ? (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-sm leading-6 text-amber-900">No approved location is linked to this account. The owner must open this page after their merchant account is approved, or add your verified account email to a location.</div>
        ) : (
          <>
            <label className="block text-xs font-bold uppercase tracking-wide text-slate-600">Business location
              <select value={applicationId} onChange={event => {
                const id = event.target.value;
                setApplicationId(id);
                setLoading(true);
                void loadWorkspace(id).catch(cause => setError(cause instanceof Error ? cause.message : 'Could not load this location.')).finally(() => setLoading(false));
              }} className="mt-2 h-12 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 shadow-sm">
                {locations.map(location => <option key={location.id} value={location.id}>{location.businessName} · {location.role}</option>)}
              </select>
            </label>

            {role === 'owner' ? (
              <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
                <div>
                  <h2 className="text-xl font-black">Add an employee</h2>
                  <p className="mt-1 text-sm leading-6 text-slate-600">Use the email on the employee’s own verified OnBar account. Their access applies only to the selected location.</p>
                </div>
                <ol className="grid gap-3 rounded-xl bg-slate-50 p-4 text-sm text-slate-700 sm:grid-cols-3">
                  <li><span className="font-black text-slate-900">1. Add their email</span><br />It must match their verified account.</li>
                  <li><span className="font-black text-slate-900">2. Choose a role</span><br />Cashier or manager permissions apply automatically.</li>
                  <li><span className="font-black text-slate-900">3. They set a PIN</span><br />The employee signs in and creates their own six-digit terminal PIN.</li>
                </ol>
                <form onSubmit={addStaff} className="grid gap-3 sm:grid-cols-[1fr_auto_auto]">
                  <Input required type="email" maxLength={254} value={email} onChange={event => setEmail(event.target.value)} placeholder="employee@example.com" className="h-12 border-slate-200 bg-white text-slate-900 placeholder:text-slate-400" />
                  <select value={newRole} onChange={event => setNewRole(event.target.value as 'manager' | 'cashier')} className="h-12 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900">
                    <option value="cashier">Cashier</option><option value="manager">Manager</option>
                  </select>
                  <Button type="submit" disabled={working || !email.trim()} className="h-12 rounded-xl font-black">Add staff</Button>
                </form>
                <p className="text-xs leading-5 text-slate-500">
                  Cashiers can fulfill orders and report routine incidents. Managers can use merchant operational actions. Owners can change roles, reset PINs, and revoke access.
                </p>
                <div className="overflow-hidden rounded-xl border border-slate-200">
                  <div className="border-b border-slate-100 bg-slate-50 px-4 py-3 text-xs font-black uppercase tracking-wide text-slate-500">Staff at this location</div>
                  <div className="divide-y divide-slate-100">
                  {members.map(member => <article key={member.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                    <div className="min-w-0">
                      <p className="break-all font-bold">{member.email}</p>
                      <p className="mt-1 text-xs text-slate-500">{member.role} · {member.status} · {member.pinConfigured ? 'PIN configured' : 'PIN not configured'}</p>
                    </div>
                    {member.role !== 'owner' && member.status === 'active' && <div className="flex gap-2">
                      <select aria-label={`Role for ${member.email}`} value={member.role} disabled={working} onChange={event => void submit('set-role', { membershipId: member.id, role: event.target.value }, 'Staff role updated.')} className="h-10 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-900">
                        <option value="cashier">Cashier</option><option value="manager">Manager</option>
                      </select>
                      {member.pinConfigured && <Button type="button" variant="outline" disabled={working} onClick={() => void submit('reset-pin', { membershipId: member.id }, 'Staff PIN reset. The employee must set a new PIN.')} className="h-10 rounded-lg border-amber-300 text-amber-800 hover:bg-amber-50">Reset PIN</Button>}
                      <Button type="button" variant="outline" disabled={working} onClick={() => void submit('revoke', { membershipId: member.id }, 'Staff access revoked.')} className="h-10 rounded-lg border-rose-300 text-rose-700 hover:bg-rose-50">Revoke</Button>
                    </div>}
                  </article>)}
                  {!members.length && <p className="p-4 text-sm text-slate-500">No staff members are assigned to this location yet.</p>}
                  </div>
                </div>
                <section className="space-y-3 rounded-xl border border-slate-200 p-4">
                  <div>
                    <h3 className="font-black">Staff access history</h3>
                    <p className="text-xs text-slate-500">Owner-only record of staff access, role, and PIN changes for this location.</p>
                  </div>
                  {auditEvents.length ? auditEvents.map(event => (
                    <article key={event.id} className="flex flex-wrap justify-between gap-2 border-t border-slate-100 pt-3 text-sm">
                      <div>
                        <p className="font-bold">{event.event_type.replace(/^staff_/, '').replaceAll('_', ' ')}</p>
                        <p className="text-xs text-slate-500">{event.actor}{typeof event.details?.email === 'string' ? ` · ${event.details.email}` : ''}</p>
                      </div>
                      <time className="text-xs text-slate-500">{new Date(event.created_at).toLocaleString()}</time>
                    </article>
                  )) : <p className="text-sm text-slate-500">No staff changes recorded yet.</p>}
                </section>
              </section>
            ) : role === 'manager' || role === 'cashier' ? (
              <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
                <div>
                  <h2 className="text-xl font-black">Your {role} access</h2>
                  <p className="mt-1 text-sm leading-6 text-slate-600">Your verified account is your identity; the PIN is an extra terminal check. PINs are securely hashed and rate-limited.</p>
                </div>
                <form onSubmit={setPin} className="grid gap-3 sm:grid-cols-3">
                  {pinConfigured && <Input required type="password" autoComplete="off" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={currentPin} onChange={event => setCurrentPin(event.target.value)} placeholder="Current 6-digit PIN" aria-label="Current PIN" className="h-12 border-slate-200 bg-white text-slate-900" />}
                  <Input required type="password" autoComplete="off" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={newPin} onChange={event => setNewPin(event.target.value)} placeholder="New 6-digit PIN" aria-label="New PIN" className="h-12 border-slate-200 bg-white text-slate-900" />
                  <Button type="submit" disabled={working || newPin.length !== 6 || (pinConfigured && currentPin.length !== 6)} className="h-12 rounded-xl font-black">{pinConfigured ? 'Change PIN' : 'Set PIN'}</Button>
                </form>
              </section>
            ) : (
              <p className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">This account has no active staff role for the selected location.</p>
            )}
          </>
        )}
      </div>
    </main>
  );
}
