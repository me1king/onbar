'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Activity, ArrowLeft, LifeBuoy, RefreshCw, Send } from 'lucide-react';
import { merchantSupabase } from '@/lib/merchantSupabaseClient';
import { supabase } from '@/lib/supabaseClient';
import { DEFAULT_MERCHANT_BILLING_COPY } from '@/lib/merchantBilling';

type Location = { id: string; business_name: string; trading_name: string | null };
type SupportTicket = {
  id: string;
  subject: string;
  description: string;
  category: string;
  priority: string;
  status: string;
  admin_response: string | null;
  created_at: string;
  updated_at: string;
};
type SupportSnapshot = {
  businessName: string;
  serviceStatus: 'operational' | 'degraded';
  checks: Array<{ service: string; status: 'operational' | 'degraded' }>;
  tickets: SupportTicket[];
  checkedAt: string;
  limitation: string;
  supportMessage: string;
};

const categories = ['Orders and payouts', 'Catalog and stock', 'Delivery', 'Account and onboarding', 'Other'];

export default function MerchantSupportPage() {
  const [token, setToken] = useState('');
  const [locations, setLocations] = useState<Location[]>([]);
  const [applicationId, setApplicationId] = useState('');
  const [snapshot, setSnapshot] = useState<SupportSnapshot | null>(null);
  const [form, setForm] = useState({ subject: '', category: categories[0], description: '' });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [accountMessage, setAccountMessage] = useState('');

  const loadSupport = useCallback(async (accessToken: string, selectedId: string) => {
    const response = await fetch(`/api/merchant/support?applicationId=${encodeURIComponent(selectedId)}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store'
    });
    const data = await response.json() as SupportSnapshot & { error?: string };
    if (!response.ok) throw new Error(data.error || 'Merchant support records could not be loaded.');
    setSnapshot(data);
    return data;
  }, []);

  const loadSnapshot = useCallback(async (accessToken: string, selectedId?: string) => {
    const locationResponse = await fetch('/api/merchant/closeout', {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store'
    });
    const locationData = await locationResponse.json() as { locations?: Location[]; error?: string };
    if (!locationResponse.ok) throw new Error(locationData.error || 'Approved business locations could not be loaded.');
    const nextLocations = locationData.locations || [];
    setLocations(nextLocations);
    const nextId = selectedId && nextLocations.some(location => location.id === selectedId)
      ? selectedId
      : nextLocations[0]?.id || '';
    setApplicationId(nextId);
    if (!nextId) {
      setSnapshot(null);
      return false;
    }
    await loadSupport(accessToken, nextId);
    return true;
  }, [loadSupport]);

  useEffect(() => {
    let active = true;
    async function initialize() {
      const authClients = [...new Set([supabase, merchantSupabase]
        .filter((client): client is NonNullable<typeof client> => client !== null))];
      const tokens = new Set<string>();
      let sessionError: Error | null = null;
      try {
        if (authClients.length === 0) throw new Error('Merchant sign-in is not configured.');
        for (const client of authClients) {
          const { data: { session }, error: clientSessionError } = await client.auth.getSession();
          if (clientSessionError) {
            sessionError = clientSessionError;
            continue;
          }
          if (session?.access_token) tokens.add(session.access_token);
        }
        if (tokens.size === 0) {
          if (active) setAccountMessage('Sign in with the verified account used for your approved merchant business.');
          return;
        }

        const linkedApplicationId = new URLSearchParams(window.location.search).get('applicationId') || '';
        let lastRequestError: Error | null = null;
        let checkedAccount = false;
        for (const accessToken of tokens) {
          if (active) setToken(accessToken);
          try {
            if (linkedApplicationId) {
              const support = await loadSupport(accessToken, linkedApplicationId);
              checkedAccount = true;
              if (active) {
                setApplicationId(linkedApplicationId);
                setLocations([{ id: linkedApplicationId, business_name: support.businessName, trading_name: null }]);
              }
              return;
            }
            if (await loadSnapshot(accessToken)) {
              checkedAccount = true;
              return;
            }
            checkedAccount = true;
          } catch (cause) {
            lastRequestError = cause instanceof Error ? cause : new Error('Merchant support could not be loaded.');
          }
        }

        if (active) {
          if (checkedAccount) {
            setAccountMessage('No approved merchant business is linked to this sign-in yet. If you have applied, use the same verified email as your application and wait for approval.');
          } else if (lastRequestError) {
            setError(lastRequestError.message);
          } else if (sessionError) {
            setError(sessionError.message);
          }
        }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Merchant support could not be loaded.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void initialize();
    return () => { active = false; };
  }, [loadSnapshot, loadSupport]);

  async function submitTicket(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !applicationId) return;
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch(`/api/merchant/support?applicationId=${encodeURIComponent(applicationId)}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(form)
      });
      const data = await response.json() as { submitted?: boolean; priorityNotice?: string | null; error?: string };
      if (!response.ok || !data.submitted) throw new Error(data.error || 'The support request could not be submitted.');
      setForm({ subject: '', category: categories[0], description: '' });
      setMessage(data.priorityNotice
        ? `Your support request is in the OnBar support queue. ${data.priorityNotice}`
        : 'Your support request is in the OnBar support queue.');
      try {
        await loadSupport(token, applicationId);
      } catch (refreshError) {
        setError(refreshError instanceof Error
          ? `Your request was submitted, but the list could not refresh: ${refreshError.message}`
          : 'Your request was submitted, but the list could not refresh.');
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The support request could not be submitted.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8 text-slate-950 sm:px-8">
      <div className="mx-auto max-w-5xl space-y-6">
        <header>
          <Link href="/merchant/network" className="mb-3 inline-flex items-center gap-2 text-sm font-bold text-emerald-800 hover:underline"><ArrowLeft size={16} /> Partner workspace</Link>
          <p className="text-xs font-black uppercase tracking-[0.2em] text-emerald-700">Merchant operations</p>
          <h1 className="mt-2 text-3xl font-black">Support & service status</h1>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">Submit an issue, track its support status, and check basic platform availability for your business.</p>
        </header>

        {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}</p>}
        {message && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">{message}</p>}
        {loading ? <p className="rounded-2xl bg-white p-6 text-sm text-slate-500">Loading merchant support…</p>
          : locations.length === 0 ? (
            <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 text-slate-700">
              <div>
                <h2 className="font-black">Merchant business not linked</h2>
                <p className="mt-2 text-sm leading-6">
                  {accountMessage || 'No approved merchant business is linked to this account.'}
                </p>
              </div>
              <div className="flex flex-wrap gap-3 text-sm font-bold">
                <Link href="/merchant/network" className="rounded-lg bg-emerald-700 px-4 py-2 text-white">Open Partner Workspace</Link>
                <Link href="/merchant/business" className="rounded-lg border border-slate-300 px-4 py-2">Check merchant application</Link>
                <Link href="/merchant/onboarding" className="rounded-lg border border-slate-300 px-4 py-2">Apply to join OnBar</Link>
              </div>
            </section>
          )
            : <>
              <label className="grid gap-2 rounded-2xl border border-slate-200 bg-white p-5 text-sm font-bold">Business location
                <select disabled={locations.length === 1} value={applicationId} onChange={event => void loadSnapshot(token, event.target.value).catch(cause => setError(cause instanceof Error ? cause.message : 'Merchant support records could not be loaded.'))} className="h-11 rounded-lg border border-slate-300 bg-white px-3 disabled:bg-slate-100">
                  {locations.map(location => <option key={location.id} value={location.id}>{location.trading_name || location.business_name}</option>)}
                </select>
              </label>

              {snapshot && <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5">
                <div className="flex items-start gap-3">
                  <Activity className={snapshot.serviceStatus === 'operational' ? 'mt-0.5 text-emerald-700' : 'mt-0.5 text-amber-700'} size={22} />
                  <div className="flex-1">
                    <h2 className="text-lg font-black">Basic service status: {snapshot.serviceStatus === 'operational' ? 'Operational' : 'Degraded'}</h2>
                    <p className="text-xs text-slate-500">Checked {new Date(snapshot.checkedAt).toLocaleString()}</p>
                  </div>
                  <button type="button" onClick={() => void loadSupport(token, applicationId).catch(cause => setError(cause instanceof Error ? cause.message : 'Refresh failed.'))} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold"><RefreshCw size={14} /> Refresh</button>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">{snapshot.checks.map(check => <div key={check.service} className="flex items-center justify-between rounded-xl bg-slate-50 p-3 text-sm"><span>{check.service}</span><strong className={check.status === 'operational' ? 'text-emerald-700' : 'text-amber-800'}>{check.status}</strong></div>)}</div>
                <p className="text-xs leading-5 text-slate-500">{snapshot.limitation}</p>
              </section>}

              <div className="grid gap-5 lg:grid-cols-[.9fr_1.1fr]">
                <form onSubmit={submitTicket} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5">
                  <div className="flex items-center gap-3"><LifeBuoy className="text-emerald-700" size={22} /><div><h2 className="text-lg font-black">Report an issue</h2><p className="text-xs text-slate-500">Your request is linked to your signed-in account and business.</p></div></div>
                  <p className="rounded-lg bg-slate-50 p-3 text-xs leading-5 text-slate-600">{snapshot?.supportMessage || DEFAULT_MERCHANT_BILLING_COPY.supportMessage}</p>
                  <label className="grid gap-1.5 text-sm font-bold">Topic
                    <select value={form.category} onChange={event => setForm(current => ({ ...current, category: event.target.value }))} className="h-11 rounded-lg border border-slate-300 bg-white px-3">{categories.map(category => <option key={category}>{category}</option>)}</select>
                  </label>
                  <label className="grid gap-1.5 text-sm font-bold">Subject
                    <input required minLength={3} maxLength={120} value={form.subject} onChange={event => setForm(current => ({ ...current, subject: event.target.value }))} className="h-11 rounded-lg border border-slate-300 px-3" />
                  </label>
                  <label className="grid gap-1.5 text-sm font-bold">What happened?
                    <textarea required minLength={10} maxLength={2000} rows={5} value={form.description} onChange={event => setForm(current => ({ ...current, description: event.target.value }))} className="rounded-lg border border-slate-300 p-3" />
                  </label>
                  <button disabled={saving} type="submit" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-emerald-700 px-5 py-3 text-sm font-black text-white disabled:opacity-50"><Send size={16} />{saving ? 'Submitting…' : 'Submit support request'}</button>
                </form>

                <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5">
                  <div className="flex items-center gap-3"><LifeBuoy className="text-emerald-700" size={22} /><div><h2 className="text-lg font-black">Your support requests</h2><p className="text-xs text-slate-500">Status and replies from the support team</p></div></div>
                  {!snapshot?.tickets.length
                    ? <p className="rounded-xl bg-slate-50 p-5 text-sm text-slate-500">No support requests have been submitted from this account.</p>
                    : <div className="space-y-3">{snapshot.tickets.map(ticket => <article key={ticket.id} className="rounded-xl border border-slate-200 p-4">
                      <div className="flex items-start justify-between gap-3"><div><p className="font-black">{ticket.subject.replace(/^\[Merchant(?::[^\]]+)?\]\s*/, '')}</p><p className="mt-1 text-xs text-slate-500">{ticket.category} · {new Date(ticket.created_at).toLocaleString()}</p></div><span className="rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-black uppercase">{ticket.status}</span></div>
                      <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-slate-600">{ticket.description}</p>
                      {ticket.admin_response && <p className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-950"><strong>OnBar reply:</strong> {ticket.admin_response}</p>}
                    </article>)}</div>}
                </section>
              </div>
            </>}
      </div>
    </main>
  );
}
