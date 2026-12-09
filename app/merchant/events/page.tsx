'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { marketSupabase } from '@/lib/marketSupabaseClient';

type Location = { id: string; business_name: string; trading_name: string | null };
type CustomerGroup = {
  id: string;
  name: string;
  spend_min_ksh: number;
  orders_min: number;
  last_order_days: number | null;
  eligible_customers: number;
};
type MerchantEvent = {
  id: string;
  title: string;
  description: string;
  venue_name: string;
  starts_at: string;
  status: string;
  published_at: string | null;
  recipient_count: number;
  audience_group_id: string | null;
};

const localInputTime = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
const money = (amount: number) => new Intl.NumberFormat('en-KE', {
  style: 'currency',
  currency: 'KES',
  maximumFractionDigits: 2
}).format(amount);

export default function MerchantEventsPage() {
  const [token, setToken] = useState('');
  const [locations, setLocations] = useState<Location[]>([]);
  const [applicationId, setApplicationId] = useState('');
  const [groups, setGroups] = useState<CustomerGroup[]>([]);
  const [events, setEvents] = useState<MerchantEvent[]>([]);
  const [optedInCustomerCount, setOptedInCustomerCount] = useState(0);
  const [groupForm, setGroupForm] = useState({ name: '', spendMinKsh: '0', ordersMin: '1', lastOrderDays: '' });
  const [eventForm, setEventForm] = useState({
    title: '',
    description: '',
    venueName: '',
    startsAt: localInputTime(new Date(Date.now() + 24 * 60 * 60 * 1000)),
    audienceGroupId: ''
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async (accessToken: string, preferredLocationId?: string) => {
    const query = preferredLocationId || applicationId;
    const suffix = query ? `?applicationId=${encodeURIComponent(query)}` : '';
    const response = await fetch(`/api/merchant/events${suffix}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store'
    });
    const result = await response.json() as {
      locations?: Location[];
      selectedLocation?: Location;
      groups?: CustomerGroup[];
      events?: MerchantEvent[];
      optedInCustomerCount?: number;
      error?: string;
    };
    if (!response.ok) throw new Error(result.error || 'Could not load merchant events.');
    const nextLocations = result.locations || [];
    setLocations(nextLocations);
    const chosen = result.selectedLocation?.id || preferredLocationId || nextLocations[0]?.id || '';
    setApplicationId(chosen);
    setGroups(result.groups || []);
    setEvents(result.events || []);
    setOptedInCustomerCount(result.optedInCustomerCount || 0);
  }, [applicationId]);

  useEffect(() => {
    let active = true;
    async function initialize() {
      try {
        if (!marketSupabase) throw new Error('Merchant sign-in is not configured.');
        const { data: { session }, error: sessionError } = await marketSupabase.auth.getSession();
        if (sessionError) throw sessionError;
        if (!session?.access_token) throw new Error('Sign in with the verified email on your approved merchant application.');
        if (active) setToken(session.access_token);
        await load(session.access_token);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not load merchant events.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void initialize();
    return () => { active = false; };
  }, [load]);

  async function post(payload: Record<string, unknown>, successMessage: string) {
    if (!token || !applicationId) return false;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/merchant/events', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ applicationId, ...payload })
      });
      const result = await response.json() as { recipientCount?: number; error?: string };
      if (!response.ok) throw new Error(result.error || 'Could not save this event action.');
      await load(token, applicationId);
      setNotice(payload.action === 'publish-event'
        ? `Event published to ${result.recipientCount || 0} consented customer${result.recipientCount === 1 ? '' : 's'} in this merchant audience.`
        : successMessage);
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save this event action.');
      return false;
    } finally {
      setSaving(false);
    }
  }

  function submitGroup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void post({
      action: 'create-group',
      ...groupForm,
      spendMinKsh: Number(groupForm.spendMinKsh),
      ordersMin: Number(groupForm.ordersMin),
      lastOrderDays: groupForm.lastOrderDays ? Number(groupForm.lastOrderDays) : null
    }, 'Customer group saved. Audience counts include only opted-in customers with completed orders at this location.')
      .then(saved => {
        if (saved) setGroupForm({ name: '', spendMinKsh: '0', ordersMin: '1', lastOrderDays: '' });
      });
  }

  function submitEvent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void post({
      action: 'create-event',
      ...eventForm,
      startsAt: new Date(eventForm.startsAt).toISOString(),
      audienceGroupId: eventForm.audienceGroupId || null
    }, 'Event draft created. Review the event details before publishing.')
      .then(saved => {
        if (saved) setEventForm(current => ({
          ...current,
          title: '',
          description: '',
          venueName: '',
          audienceGroupId: ''
        }));
      });
  }

  const groupName = (id: string | null) => groups.find(group => group.id === id)?.name || 'All opted-in customers';

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 text-slate-950 sm:px-8">
      <div className="mx-auto max-w-6xl space-y-7">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.2em] text-emerald-700">Merchant events & customer groups</p>
            <h1 className="mt-2 text-3xl font-black">Promote local events</h1>
            <p className="mt-2 max-w-3xl text-sm text-slate-600">Create bar events and reach customers only through in-app notifications when they have granted marketing consent and completed an order at this location. This does not send SMS, email, or WhatsApp messages.</p>
          </div>
          <nav className="flex flex-wrap gap-2">
            <Link href="/merchant/business" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold">Business locations</Link>
            <Link href="/merchant/procurement" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold">Supplier orders</Link>
            <Link href="/merchant/tax" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold">Tax records</Link>
          </nav>
        </header>
        {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}</p>}
        {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">{notice}</p>}
        {loading ? <section className="rounded-2xl bg-white p-6 text-slate-600">Loading event tools…</section>
          : locations.length === 0 ? <section className="rounded-2xl bg-white p-8 text-slate-600">No approved business location is linked to this account.</section>
            : (
              <>
                <label className="grid max-w-xl gap-2 text-sm font-bold">Business location
                  <select value={applicationId} onChange={event => {
                    setApplicationId(event.target.value);
                    void load(token, event.target.value);
                  }} className="h-11 rounded-lg border border-slate-300 bg-white px-3">
                    {locations.map(location => <option key={location.id} value={location.id}>{location.trading_name || location.business_name}</option>)}
                  </select>
                </label>

                <section className="grid gap-4 md:grid-cols-[1fr_auto]">
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6">
                    <p className="text-sm font-bold text-emerald-900">Consent-eligible customers at this location</p>
                    <p className="mt-2 text-4xl font-black">{optedInCustomerCount}</p>
                    <p className="mt-2 max-w-3xl text-xs leading-5 text-emerald-900">Count only. Customer names and contact details are not shown to merchant users. Eligibility requires consent for in-app marketing plus at least one paid or delivered order linked to this location.</p>
                  </div>
                  <div className="flex items-center rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
                    Group rules use completed order count, spend, and recency.
                  </div>
                </section>

                <section className="grid gap-6 lg:grid-cols-2">
                  <form onSubmit={submitGroup} className="grid content-start gap-4 rounded-2xl border border-slate-200 bg-white p-6">
                    <div><h2 className="text-xl font-black">Create customer group</h2><p className="mt-1 text-sm text-slate-600">Groups use completed orders at this location and are consent-filtered.</p></div>
                    <label className="grid gap-1 text-sm font-bold">Group name
                      <input required minLength={2} maxLength={100} value={groupForm.name}
                        onChange={event => setGroupForm(current => ({ ...current, name: event.target.value }))}
                        placeholder="Friday regulars" className="h-11 rounded-lg border border-slate-300 px-3" />
                    </label>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="grid gap-1 text-sm font-bold">Minimum spend (KES)
                        <input type="number" min="0" max="1000000000" step="0.01" value={groupForm.spendMinKsh}
                          onChange={event => setGroupForm(current => ({ ...current, spendMinKsh: event.target.value }))}
                          className="h-11 rounded-lg border border-slate-300 px-3" />
                      </label>
                      <label className="grid gap-1 text-sm font-bold">Minimum completed orders
                        <input type="number" min="0" max="100000" step="1" value={groupForm.ordersMin}
                          onChange={event => setGroupForm(current => ({ ...current, ordersMin: event.target.value }))}
                          className="h-11 rounded-lg border border-slate-300 px-3" />
                      </label>
                    </div>
                    <label className="grid gap-1 text-sm font-bold">Last order within days (optional)
                      <input type="number" min="1" max="3650" step="1" value={groupForm.lastOrderDays}
                        onChange={event => setGroupForm(current => ({ ...current, lastOrderDays: event.target.value }))}
                        placeholder="No recency limit" className="h-11 rounded-lg border border-slate-300 px-3" />
                    </label>
                    <button disabled={saving} className="rounded-xl bg-emerald-700 px-5 py-3 font-black text-white disabled:opacity-50">
                      {saving ? 'Saving…' : 'Save customer group'}
                    </button>
                    <div className="space-y-2 border-t border-slate-100 pt-4">
                      {groups.length === 0 ? <p className="text-sm text-slate-500">No groups created yet.</p>
                        : groups.map(group => (
                          <div key={group.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 p-3">
                            <span className="font-bold">{group.name}</span>
                            <span className="text-sm text-slate-600">{group.eligible_customers} eligible</span>
                            <span className="w-full text-xs text-slate-500">{money(Number(group.spend_min_ksh))} spend · {group.orders_min}+ orders{group.last_order_days ? ` · active in ${group.last_order_days} days` : ''}</span>
                          </div>
                        ))}
                    </div>
                  </form>

                  <form onSubmit={submitEvent} className="grid content-start gap-4 rounded-2xl border border-slate-200 bg-white p-6">
                    <div><h2 className="text-xl font-black">Create an event</h2><p className="mt-1 text-sm text-slate-600">Create a draft first. Publishing sends one in-app event notification to eligible, opted-in customers.</p></div>
                    <label className="grid gap-1 text-sm font-bold">Event title
                      <input required minLength={3} maxLength={160} value={eventForm.title}
                        onChange={event => setEventForm(current => ({ ...current, title: event.target.value }))}
                        placeholder="Friday DJ night" className="h-11 rounded-lg border border-slate-300 px-3" />
                    </label>
                    <label className="grid gap-1 text-sm font-bold">Venue
                      <input required minLength={2} maxLength={180} value={eventForm.venueName}
                        onChange={event => setEventForm(current => ({ ...current, venueName: event.target.value }))}
                        placeholder="Bar / venue name" className="h-11 rounded-lg border border-slate-300 px-3" />
                    </label>
                    <label className="grid gap-1 text-sm font-bold">Starts at
                      <input type="datetime-local" required value={eventForm.startsAt}
                        onChange={event => setEventForm(current => ({ ...current, startsAt: event.target.value }))}
                        className="h-11 rounded-lg border border-slate-300 px-3" />
                    </label>
                    <label className="grid gap-1 text-sm font-bold">Description
                      <textarea maxLength={2000} value={eventForm.description}
                        onChange={event => setEventForm(current => ({ ...current, description: event.target.value }))}
                        className="min-h-24 rounded-lg border border-slate-300 p-3" />
                    </label>
                    <label className="grid gap-1 text-sm font-bold">Send to
                      <select value={eventForm.audienceGroupId}
                        onChange={event => setEventForm(current => ({ ...current, audienceGroupId: event.target.value }))}
                        className="h-11 rounded-lg border border-slate-300 bg-white px-3">
                        <option value="">All opted-in customers with completed orders</option>
                        {groups.map(group => <option key={group.id} value={group.id}>{group.name} ({group.eligible_customers})</option>)}
                      </select>
                    </label>
                    <button disabled={saving} className="rounded-xl bg-emerald-700 px-5 py-3 font-black text-white disabled:opacity-50">
                      {saving ? 'Saving…' : 'Save event draft'}
                    </button>
                  </form>
                </section>

                <section className="space-y-4">
                  <h2 className="text-xl font-black">Events</h2>
                  {events.length === 0 ? <p className="rounded-2xl bg-white p-6 text-sm text-slate-600">No events yet.</p>
                    : events.map(item => (
                      <article key={item.id} className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-lg font-black">{item.title}</h3>
                            <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold capitalize">{item.status}</span>
                          </div>
                          <p className="mt-1 text-sm text-slate-600">{item.venue_name} · {new Date(item.starts_at).toLocaleString()}</p>
                          <p className="mt-1 text-xs text-slate-500">Audience: {groupName(item.audience_group_id)} · {item.recipient_count} notified</p>
                        </div>
                        {item.status === 'draft' && (
                          <button disabled={saving} onClick={() => {
                            const audience = item.audience_group_id
                              ? groups.find(group => group.id === item.audience_group_id)?.eligible_customers || 0
                              : optedInCustomerCount;
                            if (window.confirm(`Publish "${item.title}" to up to ${audience} consented customer(s) at this location? This sends only an in-app notification.`)) {
                              void post({ action: 'publish-event', eventId: item.id }, '');
                            }
                          }}
                            className="rounded-xl bg-emerald-700 px-5 py-3 text-sm font-black text-white disabled:opacity-50">
                            {saving ? 'Publishing…' : 'Publish to consented audience'}
                          </button>
                        )}
                      </article>
                    ))}
                </section>
              </>
            )}
      </div>
    </main>
  );
}
