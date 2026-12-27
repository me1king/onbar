'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { merchantSupabase } from '@/lib/merchantSupabaseClient';

type Location = { id: string; business_name: string; trading_name: string | null };
type CustomerGroup = {
  id: string;
  name: string;
  spend_min_ksh: number;
  orders_min: number;
  last_order_days: number | null;
  cohort_type: 'standard' | 'lapsed' | 'repeat_buyer';
  eligible_customers: number | null;
};
type MerchantEvent = {
  id: string;
  title: string;
  description: string;
  venue_name: string;
  starts_at: string;
  status: string;
  published_at: string | null;
  recipient_count: number | null;
  audience_group_id: string | null;
};
type MerchantOffer = {
  id: string;
  title: string;
  message: string;
  email_subject: string | null;
  email_message: string | null;
  whatsapp_message: string | null;
  creative_image_url: string | null;
  offer_code: string | null;
  terms: string | null;
  expires_at: string;
  status: string;
  published_at: string | null;
  recipient_count: number | null;
  audience_group_id: string | null;
  postOutreach: {
    eligibleRecipients: number | null;
    postOutreachCustomers: number | null;
    postOutreachOrders: number | null;
    suppressedForPrivacy: boolean;
    codeAttributedOrders: number | null;
    codeAttributionSuppressed: boolean;
    codeAttributionAvailable: boolean;
  } | null;
};
type PlanAccess = {
  planId: string;
  planName: string;
  marketingToolsEnabled: boolean;
  accessActive: boolean;
};
type CustomerBehavior = {
  windowDays: number;
  eligibleCustomers: number | null;
  completedOrders: number | null;
  repeatCustomers: number | null;
  repeatCustomerRatePercent: number | null;
  averageOrdersPerCustomer: number | null;
  averageSpendPerCustomerKsh: number | null;
  busiestOrderHour: string | null;
  suppressedForPrivacy: boolean;
};

const localInputTime = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
const money = (amount: number) => new Intl.NumberFormat('en-KE', {
  style: 'currency',
  currency: 'KES',
  maximumFractionDigits: 2
}).format(amount);

function getPreviewImageUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.toString() : '';
  } catch {
    return '';
  }
}

export default function MerchantEventsPage() {
  const [token, setToken] = useState('');
  const [locations, setLocations] = useState<Location[]>([]);
  const [applicationId, setApplicationId] = useState('');
  const [groups, setGroups] = useState<CustomerGroup[]>([]);
  const [events, setEvents] = useState<MerchantEvent[]>([]);
  const [offers, setOffers] = useState<MerchantOffer[]>([]);
  const [optedInCustomerCount, setOptedInCustomerCount] = useState<number | null>(null);
  const [planAccess, setPlanAccess] = useState<PlanAccess | null>(null);
  const [customerBehavior, setCustomerBehavior] = useState<CustomerBehavior | null>(null);
  const [groupForm, setGroupForm] = useState({
    name: '',
    cohortType: 'standard' as 'standard' | 'lapsed' | 'repeat_buyer',
    spendMinKsh: '0',
    ordersMin: '1',
    lastOrderDays: ''
  });
  const [eventForm, setEventForm] = useState({
    title: '',
    description: '',
    venueName: '',
    startsAt: localInputTime(new Date(Date.now() + 24 * 60 * 60 * 1000)),
    audienceGroupId: ''
  });
  const [offerForm, setOfferForm] = useState({
    title: '',
    message: '',
    emailSubject: '',
    emailMessage: '',
    whatsappMessage: '',
    imageUrl: '',
    offerCode: '',
    terms: '',
    expiresAt: localInputTime(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)),
    audienceGroupId: ''
  });
  const [editingOfferId, setEditingOfferId] = useState<string | null>(null);
  const [previewChannel, setPreviewChannel] = useState<'email' | 'whatsapp'>('email');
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
      offers?: MerchantOffer[];
      optedInCustomerCount?: number | null;
      planAccess?: PlanAccess;
      customerBehavior?: CustomerBehavior;
      error?: string;
    };
    if (!response.ok) throw new Error(result.error || 'Could not load merchant events.');
    const nextLocations = result.locations || [];
    setLocations(nextLocations);
    const chosen = result.selectedLocation?.id || preferredLocationId || nextLocations[0]?.id || '';
    setApplicationId(chosen);
    setGroups(result.groups || []);
    setEvents(result.events || []);
    setOffers(result.offers || []);
    setOptedInCustomerCount(result.optedInCustomerCount ?? null);
    setPlanAccess(result.planAccess || null);
    setCustomerBehavior(result.customerBehavior || null);
  }, [applicationId]);

  useEffect(() => {
    let active = true;
    async function initialize() {
      try {
        if (!merchantSupabase) throw new Error('Merchant sign-in is not configured.');
        const { data: { session }, error: sessionError } = await merchantSupabase.auth.getSession();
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
      const result = await response.json() as { recipientCount?: number | null; suppressedForPrivacy?: boolean; error?: string };
      if (!response.ok) throw new Error(result.error || 'Could not save this event action.');
      await load(token, applicationId);
      setNotice(payload.action === 'publish-event' || payload.action === 'publish-offer'
        ? result.suppressedForPrivacy
          ? `${payload.action === 'publish-offer' ? 'Offer' : 'Event'} published to a privacy-protected, consented audience at this location.`
          : `${payload.action === 'publish-offer' ? 'Offer' : 'Event'} published to ${result.recipientCount || 0} consented customers at this location.`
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
      spendMinKsh: groupForm.cohortType === 'standard' ? Number(groupForm.spendMinKsh) : 0,
      ordersMin: groupForm.cohortType === 'standard' ? Number(groupForm.ordersMin) : 1,
      lastOrderDays: groupForm.cohortType === 'standard' && groupForm.lastOrderDays ? Number(groupForm.lastOrderDays) : null
    }, 'Customer group saved. Audience counts include only opted-in customers with completed orders at this location.')
      .then(saved => {
        if (saved) setGroupForm({ name: '', cohortType: 'standard', spendMinKsh: '0', ordersMin: '1', lastOrderDays: '' });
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

  function submitOffer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void post({
      action: editingOfferId ? 'update-offer' : 'create-offer',
      ...(editingOfferId ? { offerId: editingOfferId } : {}),
      ...offerForm,
      expiresAt: new Date(offerForm.expiresAt).toISOString(),
      audienceGroupId: offerForm.audienceGroupId || null
    }, editingOfferId ? 'Offer draft updated.' : 'Offer draft created. Review the audience and details before publishing.')
      .then(saved => {
        if (saved) {
          setEditingOfferId(null);
          setOfferForm({
            title: '',
            message: '',
            emailSubject: '',
            emailMessage: '',
            whatsappMessage: '',
            imageUrl: '',
            offerCode: '',
            terms: '',
            expiresAt: localInputTime(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)),
            audienceGroupId: ''
          });
        }
      });
  }

  function editOffer(offer: MerchantOffer) {
    setEditingOfferId(offer.id);
    setOfferForm({
      title: offer.title,
      message: offer.message,
      emailSubject: offer.email_subject || offer.title,
      emailMessage: offer.email_message || offer.message,
      whatsappMessage: offer.whatsapp_message || offer.message,
      imageUrl: offer.creative_image_url || '',
      offerCode: offer.offer_code || '',
      terms: offer.terms || '',
      expiresAt: localInputTime(new Date(offer.expires_at)),
      audienceGroupId: offer.audience_group_id || ''
    });
  }

  function appendEmoji(emoji: string) {
    setOfferForm(current => ({
      ...current,
      message: `${current.message}${emoji}`,
      emailMessage: `${current.emailMessage || current.message}${emoji}`,
      whatsappMessage: `${current.whatsappMessage || current.message}${emoji}`
    }));
  }

  const groupName = (id: string | null) => groups.find(group => group.id === id)?.name || 'All opted-in customers';
  const audienceSize = (count: number | null) => count === null ? 'privacy-protected audience' : `up to ${count} opted-in customer(s)`;
  const cohortLabel = (group: CustomerGroup) => group.cohort_type === 'lapsed'
    ? 'No completed order in 30–180 days'
    : group.cohort_type === 'repeat_buyer'
      ? '2+ completed orders'
      : `${money(Number(group.spend_min_ksh))} spend · ${group.orders_min}+ orders${group.last_order_days ? ` · active in ${group.last_order_days} days` : ''}`;

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 text-slate-950 sm:px-8">
      <div className="mx-auto max-w-6xl space-y-7">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.2em] text-emerald-700">Merchant events & customer groups</p>
            <h1 className="mt-2 text-3xl font-black">Promote local events</h1>
            <p className="mt-2 max-w-3xl text-sm text-slate-600">Create event and offer messages for opted-in customers who have completed an order at this location. Email and WhatsApp copy, emoji, and image previews are editable, but publishing sends only an in-app notification—not external email or WhatsApp messages.</p>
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

                {!planAccess?.marketingToolsEnabled || !planAccess.accessActive ? (
                  <section className="rounded-2xl border border-amber-200 bg-amber-50 p-6">
                    <h2 className="text-xl font-black text-amber-950">Customer groups and promotions are a Growth feature</h2>
                    <p className="mt-2 max-w-3xl text-sm leading-6 text-amber-950/85">
                      This shop is currently on {planAccess?.planName || 'Starter'} without an active Growth or Multi-location trial or paid subscription. Review the plan benefits and your written offer in billing to unlock aggregate customer insights, purchase-history groups, and in-app event/offer promotions.
                    </p>
                    <Link href="/merchant/billing" className="mt-4 inline-flex min-h-11 items-center rounded-xl bg-emerald-800 px-4 text-sm font-black text-white">View plans & billing</Link>
                  </section>
                ) : (
                <>
                <section className="grid gap-4 md:grid-cols-[1fr_auto]">
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6">
                    <p className="text-sm font-bold text-emerald-900">Consent-eligible customers at this location</p>
                    <p className="mt-2 text-4xl font-black">{optedInCustomerCount ?? '—'}</p>
                    <p className="mt-2 max-w-3xl text-xs leading-5 text-emerald-900">Aggregate count only. Groups require both marketing and in-app marketing consent plus a paid or delivered order at this location. Cohorts below five are suppressed.</p>
                  </div>
                  <div className="flex items-center rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
                    Group rules use completed order count, spend, and recency.
                  </div>
                </section>

                {customerBehavior && (
                  <section className="space-y-3">
                    <div>
                      <h2 className="text-xl font-black">Customer behavior · last {customerBehavior.windowDays} days</h2>
                      <p className="mt-1 text-xs text-slate-500">Aggregate behavior from opted-in customers with paid or delivered orders at this location. Individual identities and contact details are never shown.</p>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <article className="rounded-2xl border border-slate-200 bg-white p-4">
                        <p className="text-2xl font-black">{customerBehavior.eligibleCustomers ?? '—'}</p>
                        <p className="mt-1 text-xs font-bold uppercase text-slate-500">Consented customers</p>
                      </article>
                      <article className="rounded-2xl border border-slate-200 bg-white p-4">
                        <p className="text-2xl font-black">{customerBehavior.completedOrders ?? '—'}</p>
                        <p className="mt-1 text-xs font-bold uppercase text-slate-500">Completed orders</p>
                      </article>
                      <article className="rounded-2xl border border-slate-200 bg-white p-4">
                        <p className="text-2xl font-black">{customerBehavior.repeatCustomerRatePercent === null ? '—' : `${customerBehavior.repeatCustomerRatePercent}%`}</p>
                        <p className="mt-1 text-xs font-bold uppercase text-slate-500">Repeat customer rate</p>
                      </article>
                      <article className="rounded-2xl border border-slate-200 bg-white p-4">
                        <p className="text-2xl font-black">{customerBehavior.busiestOrderHour || '—'}</p>
                        <p className="mt-1 text-xs font-bold uppercase text-slate-500">Busiest order hour</p>
                      </article>
                    </div>
                    {customerBehavior.suppressedForPrivacy
                      ? <p className="rounded-lg bg-slate-100 p-3 text-xs leading-5 text-slate-600">Customer and order totals, repeat rate and spend details are hidden until at least five opted-in customers appear in this reporting window.</p>
                      : <p className="text-xs text-slate-500">Average {customerBehavior.averageOrdersPerCustomer ?? '—'} orders per opted-in customer · average customer spend {customerBehavior.averageSpendPerCustomerKsh == null ? '—' : money(customerBehavior.averageSpendPerCustomerKsh)}.</p>}
                  </section>
                )}

                <section className="grid gap-6 lg:grid-cols-2">
                  <form onSubmit={submitGroup} className="grid content-start gap-4 rounded-2xl border border-slate-200 bg-white p-6">
                    <div><h2 className="text-xl font-black">Create customer group</h2><p className="mt-1 text-sm text-slate-600">Groups use completed orders at this location and are consent-filtered.</p></div>
                    <label className="grid gap-1 text-sm font-bold">Group name
                      <input required minLength={2} maxLength={100} value={groupForm.name}
                        onChange={event => setGroupForm(current => ({ ...current, name: event.target.value }))}
                        placeholder="Friday regulars" className="h-11 rounded-lg border border-slate-300 px-3" />
                    </label>
                    <label className="grid gap-1 text-sm font-bold">Customer cohort
                      <select value={groupForm.cohortType}
                        onChange={event => setGroupForm(current => ({
                          ...current,
                          cohortType: event.target.value as 'standard' | 'lapsed' | 'repeat_buyer'
                        }))}
                        className="h-11 rounded-lg border border-slate-300 bg-white px-3">
                        <option value="standard">Custom activity rules</option>
                        <option value="lapsed">Lapsed · no completed order in 30–180 days</option>
                        <option value="repeat_buyer">Repeat buyers · 2+ completed orders</option>
                      </select>
                    </label>
                    {groupForm.cohortType === 'standard' && <>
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
                    </>}
                    <button disabled={saving} className="rounded-xl bg-emerald-700 px-5 py-3 font-black text-white disabled:opacity-50">
                      {saving ? 'Saving…' : 'Save customer group'}
                    </button>
                    <div className="space-y-2 border-t border-slate-100 pt-4">
                      {groups.length === 0 ? <p className="text-sm text-slate-500">No groups created yet.</p>
                        : groups.map(group => (
                          <div key={group.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 p-3">
                            <span className="font-bold">{group.name}</span>
                            <span className="text-sm text-slate-600">{group.eligible_customers === null ? 'Suppressed (<5)' : `${group.eligible_customers} eligible`}</span>
                            <span className="w-full text-xs text-slate-500">{cohortLabel(group)}</span>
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
                        {groups.map(group => <option key={group.id} value={group.id}>{group.name} ({group.eligible_customers ?? 'suppressed'})</option>)}
                      </select>
                    </label>
                    <button disabled={saving} className="rounded-xl bg-emerald-700 px-5 py-3 font-black text-white disabled:opacity-50">
                      {saving ? 'Saving…' : 'Save event draft'}
                    </button>
                  </form>
                </section>

                <section className="grid gap-6 lg:grid-cols-2">
                  <form onSubmit={submitOffer} className="grid content-start gap-4 rounded-2xl border border-emerald-200 bg-white p-6">
                    <div><h2 className="text-xl font-black">{editingOfferId ? 'Edit offer draft' : 'Create a curated offer'}</h2><p className="mt-1 text-sm text-slate-600">Write an in-app offer and prepare editable email and WhatsApp previews. External messages are not sent from this page.</p></div>
                    <label className="grid gap-1 text-sm font-bold">Offer title
                      <input required minLength={3} maxLength={120} value={offerForm.title}
                        onChange={event => setOfferForm(current => ({ ...current, title: event.target.value }))}
                        placeholder="10% off this weekend" className="h-11 rounded-lg border border-slate-300 px-3" />
                    </label>
                    <label className="grid gap-1 text-sm font-bold">Offer message
                      <textarea required minLength={10} maxLength={500} value={offerForm.message}
                        onChange={event => setOfferForm(current => ({ ...current, message: event.target.value }))}
                        placeholder="Tell customers what the offer includes and how to redeem it." className="min-h-24 rounded-lg border border-slate-300 p-3" />
                    </label>
                    <div className="flex flex-wrap items-center gap-2" aria-label="Add emoji to offer message">
                      <span className="text-xs font-bold text-slate-600">Add emoji:</span>
                      {['✨', '🎉', '🥂', '🎁', '💛'].map(emoji => (
                        <button key={emoji} type="button" onClick={() => appendEmoji(emoji)}
                          className="rounded-lg border border-slate-200 px-2.5 py-1 text-lg hover:bg-slate-50"
                          aria-label={`Add ${emoji} emoji`}>{emoji}</button>
                      ))}
                    </div>
                    <div className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
                      <p className="text-sm font-black">Channel copy and creative</p>
                      <label className="grid gap-1 text-sm font-bold">Email subject
                        <input maxLength={120} value={offerForm.emailSubject}
                          onChange={event => setOfferForm(current => ({ ...current, emailSubject: event.target.value }))}
                          placeholder={offerForm.title || 'Offer subject'} className="h-11 rounded-lg border border-slate-300 bg-white px-3" />
                      </label>
                      <label className="grid gap-1 text-sm font-bold">Email body
                        <textarea maxLength={5000} value={offerForm.emailMessage}
                          onChange={event => setOfferForm(current => ({ ...current, emailMessage: event.target.value }))}
                          placeholder={offerForm.message || 'Email message (defaults to the offer message)'}
                          className="min-h-24 rounded-lg border border-slate-300 bg-white p-3" />
                      </label>
                      <label className="grid gap-1 text-sm font-bold">WhatsApp message
                        <textarea maxLength={1024} value={offerForm.whatsappMessage}
                          onChange={event => setOfferForm(current => ({ ...current, whatsappMessage: event.target.value }))}
                          placeholder={offerForm.message || 'WhatsApp message (defaults to the offer message)'}
                          className="min-h-20 rounded-lg border border-slate-300 bg-white p-3" />
                      </label>
                      <label className="grid gap-1 text-sm font-bold">Campaign image HTTPS URL (optional)
                        <input type="url" maxLength={2048} value={offerForm.imageUrl}
                          onChange={event => setOfferForm(current => ({ ...current, imageUrl: event.target.value }))}
                          placeholder="https://example.com/offer-image.jpg" className="h-11 rounded-lg border border-slate-300 bg-white px-3" />
                      </label>
                      <p className="text-xs leading-5 text-slate-500">The image link is shown in previews and saved with this draft; it is not attached to any external message.</p>
                      {offerForm.imageUrl && !getPreviewImageUrl(offerForm.imageUrl) && (
                        <p role="alert" className="text-xs font-semibold text-rose-700">Use a valid HTTPS image URL without embedded credentials.</p>
                      )}
                      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                        <div className="flex border-b border-slate-200 p-2" role="tablist" aria-label="Campaign preview channel">
                          <button type="button" role="tab" aria-selected={previewChannel === 'email'}
                            onClick={() => setPreviewChannel('email')}
                            className={`rounded-lg px-3 py-2 text-sm font-bold ${previewChannel === 'email' ? 'bg-emerald-100 text-emerald-900' : 'text-slate-600'}`}>Email preview</button>
                          <button type="button" role="tab" aria-selected={previewChannel === 'whatsapp'}
                            onClick={() => setPreviewChannel('whatsapp')}
                            className={`rounded-lg px-3 py-2 text-sm font-bold ${previewChannel === 'whatsapp' ? 'bg-emerald-100 text-emerald-900' : 'text-slate-600'}`}>WhatsApp preview</button>
                        </div>
                        {previewChannel === 'email' ? (
                          <div className="mx-auto max-w-md p-5">
                            <p className="text-xs text-slate-500">Inbox · Email preview only</p>
                            <p className="mt-3 text-xs text-slate-500">Subject</p>
                            <h3 className="font-black">{offerForm.emailSubject || offerForm.title || 'Your offer subject'}</h3>
                            {getPreviewImageUrl(offerForm.imageUrl) && (
                              <div role="img" aria-label="Email campaign image preview"
                                className="mt-4 h-40 rounded-xl bg-slate-100 bg-cover bg-center"
                                style={{ backgroundImage: `url(${JSON.stringify(getPreviewImageUrl(offerForm.imageUrl))})` }} />
                            )}
                            <p className="mt-4 whitespace-pre-wrap text-sm leading-6 text-slate-700">{offerForm.emailMessage || offerForm.message || 'Your email message will appear here.'}</p>
                            <p className="mt-5 border-t border-slate-100 pt-3 text-xs text-slate-400">This is a mock preview, not a sent email.</p>
                          </div>
                        ) : (
                          <div className="bg-[#efeae2] p-5">
                            <div className="mx-auto max-w-sm rounded-2xl bg-white p-4 shadow-sm">
                              <p className="text-xs font-bold text-emerald-800">WhatsApp · Preview only</p>
                              {getPreviewImageUrl(offerForm.imageUrl) && (
                                <div role="img" aria-label="WhatsApp campaign image preview"
                                  className="mt-3 h-36 rounded-xl bg-slate-100 bg-cover bg-center"
                                  style={{ backgroundImage: `url(${JSON.stringify(getPreviewImageUrl(offerForm.imageUrl))})` }} />
                              )}
                              <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-slate-800">{offerForm.whatsappMessage || offerForm.message || 'Your WhatsApp message will appear here.'}</p>
                              <p className="mt-2 text-right text-[10px] text-slate-400">now</p>
                            </div>
                            <p className="mt-3 text-center text-xs text-slate-500">An approved Meta marketing template and explicit WhatsApp marketing consent are required before delivery can be enabled.</p>
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="grid gap-1 text-sm font-bold">Offer code (optional)
                        <input maxLength={40} value={offerForm.offerCode}
                          onChange={event => setOfferForm(current => ({ ...current, offerCode: event.target.value }))}
                          className="h-11 rounded-lg border border-slate-300 px-3" />
                      </label>
                      <label className="grid gap-1 text-sm font-bold">Expires at
                        <input required type="datetime-local" value={offerForm.expiresAt}
                          onChange={event => setOfferForm(current => ({ ...current, expiresAt: event.target.value }))}
                          className="h-11 rounded-lg border border-slate-300 px-3" />
                      </label>
                    </div>
                    <label className="grid gap-1 text-sm font-bold">Terms (optional)
                      <textarea maxLength={500} rows={2} value={offerForm.terms}
                        onChange={event => setOfferForm(current => ({ ...current, terms: event.target.value }))}
                        className="rounded-lg border border-slate-300 p-3" />
                    </label>
                    <label className="grid gap-1 text-sm font-bold">Send to
                      <select value={offerForm.audienceGroupId}
                        onChange={event => setOfferForm(current => ({ ...current, audienceGroupId: event.target.value }))}
                        className="h-11 rounded-lg border border-slate-300 bg-white px-3">
                        <option value="">All opted-in customers with completed orders</option>
                        {groups.map(group => <option key={group.id} value={group.id}>{group.name} ({group.eligible_customers ?? 'suppressed'})</option>)}
                      </select>
                    </label>
                    <button disabled={saving} className="rounded-xl bg-emerald-700 px-5 py-3 font-black text-white disabled:opacity-50">
                      {saving ? 'Saving…' : editingOfferId ? 'Update offer draft' : 'Save offer draft'}
                    </button>
                    {editingOfferId && (
                      <button type="button" disabled={saving} onClick={() => {
                        setEditingOfferId(null);
                        setOfferForm({
                          title: '', message: '', emailSubject: '', emailMessage: '',
                          whatsappMessage: '', imageUrl: '', offerCode: '', terms: '',
                          expiresAt: localInputTime(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)),
                          audienceGroupId: ''
                        });
                      }} className="rounded-xl border border-slate-300 px-5 py-3 font-bold text-slate-700 disabled:opacity-50">
                        Cancel editing
                      </button>
                    )}
                  </form>
                  <section className="space-y-3">
                    <h2 className="text-xl font-black">Offer messages</h2>
                    {offers.length === 0 ? <p className="rounded-2xl bg-white p-6 text-sm text-slate-600">No offer messages yet.</p>
                      : offers.map(offer => (
                        <article key={offer.id} className="rounded-2xl border border-slate-200 bg-white p-5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 className="font-black">{offer.title}</h3>
                            <div className="flex items-center gap-2">
                              <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold capitalize">{offer.status}</span>
                              {offer.status === 'draft' && (
                                <button type="button" onClick={() => editOffer(offer)}
                                  className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">
                                  Edit draft
                                </button>
                              )}
                            </div>
                          </div>
                          <p className="mt-2 whitespace-pre-wrap text-sm text-slate-600">{offer.message}</p>
                          {(offer.email_subject || offer.creative_image_url) && (
                            <p className="mt-2 text-xs text-slate-500">
                              Email preview: {offer.email_subject || offer.title}
                              {offer.creative_image_url ? ' · Image in preview' : ''}
                            </p>
                          )}
                          {offer.offer_code && <p className="mt-2 text-xs font-bold">Code: {offer.offer_code}</p>}
                          {offer.terms && <p className="mt-1 text-xs text-slate-500">{offer.terms}</p>}
                          <p className="mt-2 text-xs text-slate-500">Expires {new Date(offer.expires_at).toLocaleString()} · Audience: {groupName(offer.audience_group_id)} · {offer.recipient_count === null ? 'notification count suppressed' : `${offer.recipient_count} notified`}</p>
                          {offer.status === 'published' && offer.postOutreach && (
                            <div className="mt-4 rounded-xl bg-slate-50 p-4">
                              <p className="text-sm font-bold">Post-outreach association · this location</p>
                              <p className="mt-1 text-xs leading-5 text-slate-600">Completed orders after publication among current consent-eligible recipients. Association only; this does not establish causal lift.</p>
                              {offer.postOutreach.suppressedForPrivacy
                                ? <p className="mt-2 text-xs font-bold text-slate-600">Results suppressed for privacy (fewer than five consent-eligible recipients).</p>
                                : <p className="mt-2 text-sm text-slate-700">{offer.postOutreach.postOutreachOrders ?? 0} completed order(s) across {offer.postOutreach.postOutreachCustomers ?? 0} customer(s) after outreach.</p>}
                              {offer.offer_code && (
                                <p className="mt-2 text-xs leading-5 text-slate-700">
                                  Code-attributed delivered orders:{' '}
                                  {!offer.postOutreach.codeAttributionAvailable
                                    ? 'install the offer-code attribution migration'
                                    : offer.postOutreach.codeAttributionSuppressed
                                      ? 'hidden until at least five orders are recorded'
                                      : offer.postOutreach.codeAttributedOrders ?? 0}
                                  . A code redemption is an attribution signal, not proof the campaign caused the order.
                                </p>
                              )}
                            </div>
                          )}
                          {offer.status === 'draft' && (
                            <button disabled={saving} onClick={() => {
                              const audience = offer.audience_group_id
                                ? groups.find(group => group.id === offer.audience_group_id)?.eligible_customers ?? null
                                : optedInCustomerCount;
                              if (window.confirm(`Publish "${offer.title}" to ${audienceSize(audience)} at this location via in-app notification?`)) {
                                void post({ action: 'publish-offer', offerId: offer.id }, '');
                              }
                            }} className="mt-3 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-black text-white disabled:opacity-50">
                              {saving ? 'Publishing…' : 'Publish to consented audience'}
                            </button>
                          )}
                        </article>
                      ))}
                  </section>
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
                          <p className="mt-1 text-xs text-slate-500">Audience: {groupName(item.audience_group_id)} · {item.recipient_count === null ? 'notification count suppressed' : `${item.recipient_count} notified`}</p>
                        </div>
                        {item.status === 'draft' && (
                          <button disabled={saving} onClick={() => {
                            const audience = item.audience_group_id
                              ? groups.find(group => group.id === item.audience_group_id)?.eligible_customers ?? null
                              : optedInCustomerCount;
                            if (window.confirm(`Publish "${item.title}" to ${audienceSize(audience)} at this location? This sends only an in-app notification.`)) {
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
              </>
            )}
      </div>
    </main>
  );
}
