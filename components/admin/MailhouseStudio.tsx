'use client';

import Link from 'next/link';
import Image from 'next/image';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { ArrowLeft, CheckCircle2, Clock3, FolderOpen, LoaderCircle, Mail, RefreshCw, Save, Send, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import MailhouseFlowEditor from '@/components/admin/MailhouseFlowEditor';
import { DEFAULT_WAITLIST_WELCOME_TEMPLATE, type WaitlistWelcomeTemplate } from '@/lib/waitlistWelcomeTemplate';
import {
  MAILHOUSE_MAX_SCHEDULE_DELAY_MS,
  MAILHOUSE_MIN_SCHEDULE_DELAY_MS
} from '@/lib/mailhouseSchedule.mjs';
import {
  MAILHOUSE_MIN_INTEREST_AUDIENCE_SIZE,
  MAILHOUSE_TASTE_CATEGORIES,
  type MailhouseTasteCategory
} from '@/lib/mailhouseAudience';
import {
  MAILHOUSE_CAMPAIGN_PALETTES,
  MAILHOUSE_CAMPAIGN_THEMES,
  MAILHOUSE_CAMPAIGN_THEME_LABELS,
  type MailhouseCampaignTheme
} from '@/lib/mailhouseThemes';

type StudioProduct = {
  id: number;
  name: string;
  price: number;
  image_url?: string | null;
  category?: string | null;
  sub_category?: string | null;
  stock?: number | null;
  variant_prices?: Record<string, number | string> | null;
  variant_stock?: Record<string, number> | null;
};

type CampaignMetrics = { sent: number; failed: number; opened: number; clicked: number };
type StudioCampaign = {
  id: string;
  name: string;
  email_subject: string | null;
  status: string;
  recipient_count: number;
  sent_count: number;
  failed_count: number;
  created_at: string;
  updated_at: string;
  scheduled_at: string | null;
  error_message: string | null;
  design_config: Design | null;
  metrics: CampaignMetrics;
};

type CampaignDelivery = {
  id: string;
  recipient_email: string | null;
  status: 'sent' | 'failed';
  error_message: string | null;
  provider_message_id: string | null;
  provider_delivery_status: string | null;
  provider_updated_at: string | null;
  created_at: string;
};

type CampaignReport = {
  campaign: Pick<StudioCampaign, 'id' | 'name' | 'email_subject' | 'status' | 'recipient_count' | 'sent_count' | 'failed_count' | 'error_message'>;
  deliveries: CampaignDelivery[];
  total: number;
  page: number;
  pageSize: number;
};

type StudioTestMessage = {
  id: string;
  recipient_email: string;
  subject: string;
  status: string;
  provider_message_id: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
};

type StudioData = {
  provider: { provider: string | null; from: string; configured: boolean };
  schedulerConfigured: boolean;
  audienceCounts: { newsletter: number; waitlist: number };
  tasteAudienceCounts: Partial<Record<MailhouseTasteCategory, number>>;
  tasteAudienceWarning?: string;
  welcomeTemplate: WaitlistWelcomeTemplate;
  products: StudioProduct[];
  testMessages: StudioTestMessage[];
  testHistoryWarning?: string;
  campaigns: StudioCampaign[];
};

type Design = {
  audience: 'newsletter' | 'waitlist' | 'taste';
  tasteCategory: MailhouseTasteCategory | '';
  subject: string;
  previewText: string;
  headline: string;
  story: string;
  offer: string;
  ctaLabel: string;
  ctaUrl: string;
  heroImageUrl: string;
  businessAddress: string;
  theme: MailhouseCampaignTheme;
  productIds: number[];
  alcoholNotice: boolean;
};

const initialDesign: Design = {
  audience: 'newsletter',
  tasteCategory: '',
  subject: '',
  previewText: '',
  headline: '',
  story: '',
  offer: '',
  ctaLabel: 'Shop the menu',
  ctaUrl: 'https://www.onlinebar.co.ke/shop',
  heroImageUrl: '',
  businessAddress: '',
  theme: 'amber',
  productIds: [],
  alcoholNotice: true
};

function money(value: number) {
  return `KSh ${Math.round(value).toLocaleString('en-KE')}`;
}

function dateLabel(value: string) {
  return new Date(value).toLocaleString('en-KE', { dateStyle: 'medium', timeStyle: 'short' });
}

function providerEventLabel(event: string) {
  const labels: Record<string, string> = {
    'email.delivered': 'Delivered to recipient mail server',
    'email.bounced': 'Bounced by recipient mail server',
    'email.complained': 'Marked as spam',
    'email.opened': 'Open event received',
    'email.clicked': 'Click event received',
    'email.failed': 'Resend reported a send failure'
  };
  return labels[event] || `Resend event: ${event}`;
}

function testMessageStatusLabel(status: string) {
  const labels: Record<string, string> = {
    sending: 'Sending',
    sent: 'Accepted by Resend · waiting for delivery confirmation',
    delivered: 'Delivered to recipient mail server · check inbox or spam',
    opened: 'Opened',
    clicked: 'Link clicked',
    bounced: 'Bounced · recipient server rejected it',
    complained: 'Marked as spam',
    failed: 'Failed'
  };
  return labels[status] || status;
}

export default function MailhouseStudio() {
  const [data, setData] = useState<StudioData | null>(null);
  const [design, setDesign] = useState<Design>(initialDesign);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [scheduleLocal, setScheduleLocal] = useState('');
  const [welcomeTemplate, setWelcomeTemplate] = useState<WaitlistWelcomeTemplate>(DEFAULT_WAITLIST_WELCOME_TEMPLATE);
  const [testEmail, setTestEmail] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [productVariety, setProductVariety] = useState('__all__');
  const [draftFolderOpen, setDraftFolderOpen] = useState(true);
  const [report, setReport] = useState<CampaignReport | null>(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportError, setReportError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/admin/email-studio', { cache: 'no-store' });
      const result = await response.json() as StudioData & { error?: string };
      if (!response.ok) throw new Error(result.error || 'Mailhouse could not connect to the app database.');
      setData(result);
      setWelcomeTemplate(result.welcomeTemplate);
    } catch (cause) {
      console.error('[Mailhouse] Load failed:', cause);
      setError(cause instanceof Error ? cause.message : 'Mailhouse could not connect to the app database.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const selectedProducts = useMemo(() =>
    (data?.products || []).filter(product => design.productIds.includes(product.id)),
  [data?.products, design.productIds]);
  const productVarieties = useMemo(() => {
    const varieties = new Map<string, { label: string; count: number }>();
    for (const product of data?.products || []) {
      const productLabels = new Map<string, string>();
      for (const value of [product.category, product.sub_category]) {
        const label = value?.trim();
        if (label) productLabels.set(label.toLowerCase(), label);
      }
      for (const [value, label] of productLabels) {
        const existing = varieties.get(value);
        varieties.set(value, { label, count: (existing?.count || 0) + 1 });
      }
    }
    return [...varieties.entries()]
      .map(([value, variety]) => ({ value, ...variety }))
      .sort((left, right) => left.label.localeCompare(right.label));
  }, [data?.products]);
  const filteredProducts = useMemo(() => {
    if (productVariety === '__all__') return data?.products || [];
    return (data?.products || []).filter(product =>
      [product.category, product.sub_category]
        .some(value => value?.trim().toLowerCase() === productVariety)
    );
  }, [data?.products, productVariety]);
  const palette = MAILHOUSE_CAMPAIGN_PALETTES[design.theme];

  function update<K extends keyof Design>(key: K, value: Design[K]) {
    setDesign(previous => ({ ...previous, [key]: value }));
  }

  function updateWelcomeTemplate<K extends keyof WaitlistWelcomeTemplate>(key: K, value: WaitlistWelcomeTemplate[K]) {
    setWelcomeTemplate(previous => ({ ...previous, [key]: value }));
  }

  async function saveWelcomeTemplate() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/admin/email-studio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'save_welcome_template', template: welcomeTemplate })
      });
      const result = await response.json() as { error?: string; welcomeTemplate?: WaitlistWelcomeTemplate };
      if (!response.ok || !result.welcomeTemplate) throw new Error(result.error || 'Mailhouse could not save the welcome template.');
      setWelcomeTemplate(result.welcomeTemplate);
      setData(previous => previous ? { ...previous, welcomeTemplate: result.welcomeTemplate as WaitlistWelcomeTemplate } : previous);
      setNotice('Waitlist welcome template saved. New account welcome emails will use this copy.');
    } catch (cause) {
      console.error('[Mailhouse] Welcome template save failed:', cause);
      setError(cause instanceof Error ? cause.message : 'Mailhouse could not save the welcome template.');
    } finally {
      setBusy(false);
    }
  }

  async function submit(
    action: 'save_draft' | 'send_test' | 'send_campaign' | 'schedule_campaign',
    event?: FormEvent<HTMLFormElement>,
    scheduledAt?: string
  ) {
    event?.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/admin/email-studio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          design,
          ...(action === 'send_test' ? { testEmail } : {}),
          ...(draftId ? { draftId } : {}),
          ...(scheduledAt ? { scheduledAt } : {})
        })
      });
      const result = await response.json() as {
        error?: string;
        saved?: boolean;
        sent?: boolean;
        provider?: string;
        messageId?: string;
        destination?: string;
        campaignId?: string;
        scheduledAt?: string;
        delivered?: number;
        failed?: number;
      };
      if (!response.ok) throw new Error(result.error || 'Mailhouse could not complete that action.');
      if (action === 'save_draft' && result.campaignId) setDraftId(result.campaignId);
      if (action === 'send_campaign' || action === 'schedule_campaign') setDraftId(null);
      setNotice(action === 'save_draft'
        ? 'Draft saved in the Drafts folder.'
        : action === 'send_test'
          ? `${result.provider || 'Resend'} accepted the test email for ${result.destination || testEmail}.${result.messageId ? ` Message ID: ${result.messageId}.` : ''} Check Email Command Center for the send record.`
          : action === 'schedule_campaign'
            ? `Campaign scheduled for ${result.scheduledAt ? dateLabel(result.scheduledAt) : scheduleLocal}. The scheduler checks every 5 minutes.`
            : `Resend accepted ${result.delivered || 0} consented recipient email(s). Check the send report below for each address and message ID.`);
      if (action === 'schedule_campaign') setScheduleLocal('');
      await load();
    } catch (cause) {
      console.error('[Mailhouse] Campaign action failed:', cause);
      await load();
      setError(cause instanceof Error ? cause.message : 'Mailhouse could not complete that action.');
    } finally {
      setBusy(false);
    }
  }

  function toggleProduct(id: number) {
    setDesign(previous => ({
      ...previous,
      productIds: previous.productIds.includes(id)
        ? previous.productIds.filter(productId => productId !== id)
        : previous.productIds.length < 3 ? [...previous.productIds, id] : previous.productIds
    }));
  }

  function editDraft(campaign: StudioCampaign) {
    if (campaign.status !== 'Draft' || !campaign.design_config) return;
    setDraftId(campaign.id);
    setDesign(campaign.design_config);
    setScheduleLocal('');
    setNotice(`Loaded draft “${campaign.email_subject || campaign.name}”.`);
    setError('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function sendCampaign() {
    const audienceSize = design.audience === 'taste'
      ? design.tasteCategory ? data?.tasteAudienceCounts[design.tasteCategory] || 0 : 0
      : data?.audienceCounts[design.audience] || 0;
    const audienceLabel = design.audience === 'taste'
      ? `${design.tasteCategory} interest`
      : design.audience;
    if (!window.confirm(`Send “${design.subject}” now to up to ${audienceSize} consented, unsuppressed ${audienceLabel} contacts?`)) return;
    void submit('send_campaign');
  }

  function scheduleCampaign() {
    const scheduledTimestamp = new Date(scheduleLocal).getTime();
    if (!scheduleLocal || !Number.isFinite(scheduledTimestamp)) {
      setError('Choose a date and time for the scheduled send.');
      return;
    }
    if (scheduledTimestamp < Date.now() + MAILHOUSE_MIN_SCHEDULE_DELAY_MS
      || scheduledTimestamp > Date.now() + MAILHOUSE_MAX_SCHEDULE_DELAY_MS) {
      setError('Choose a send time at least 5 minutes from now and within the next 90 days.');
      return;
    }
    if (!window.confirm(`Schedule “${design.subject}” to send to eligible, unsuppressed ${design.audience} contacts at ${new Date(scheduledTimestamp).toLocaleString()}?`)) return;
    void submit('schedule_campaign', undefined, new Date(scheduledTimestamp).toISOString());
  }

  function startNewCampaign() {
    setDraftId(null);
    setDesign({ ...initialDesign, productIds: [] });
    setScheduleLocal('');
    setNotice('Started a new campaign.');
    setError('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function cancelScheduledCampaign(campaignId: string) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/admin/email-studio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cancel_scheduled_campaign', campaignId })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Scheduled campaign could not be cancelled.');
      setNotice('Scheduled send cancelled. The campaign is back in the Drafts folder.');
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Scheduled campaign could not be cancelled.');
    } finally {
      setBusy(false);
    }
  }

  async function loadCampaignReport(campaignId: string, page = 0) {
    setReportLoading(true);
    setReportError('');
    setReport(null);
    try {
      const response = await fetch(`/api/admin/email-studio?campaignId=${encodeURIComponent(campaignId)}&page=${page}`, { cache: 'no-store' });
      const result = await response.json() as CampaignReport & { error?: string };
      if (!response.ok) throw new Error(result.error || 'Campaign send report could not be loaded.');
      setReport(result);
    } catch (cause) {
      setReportError(cause instanceof Error ? cause.message : 'Campaign send report could not be loaded.');
    } finally {
      setReportLoading(false);
    }
  }

  return (
    <main className="min-h-screen space-y-6 bg-slate-50 p-4 text-slate-950 sm:p-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Link className="inline-flex items-center gap-2 text-sm font-bold text-slate-600 hover:text-slate-950" href="/lord/communications/email">
            <ArrowLeft size={16} /> Email Command Center
          </Link>
          <p className="mt-5 text-xs font-black uppercase tracking-[0.2em] text-violet-700">Email builder · live app connection</p>
          <h1 className="mt-2 text-3xl font-black tracking-tight sm:text-4xl">Mailhouse Studio</h1>
          <p className="mt-2 max-w-3xl text-sm text-slate-600">Save and reopen drafts, test through Resend, schedule a one-time campaign, and inspect accepted or failed addresses.</p>
        </div>
        <Button type="button" variant="outline" onClick={() => void load()} disabled={loading} className="rounded-xl">
          <RefreshCw size={15} className={`mr-2 ${loading ? 'animate-spin' : ''}`} /> Refresh connected data
        </Button>
      </header>

      {error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">{error}</div>}
      {notice && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900"><CheckCircle2 className="mr-2 inline" size={16} />{notice}</div>}

      <section className="grid gap-3 sm:grid-cols-3">
        <Card className="rounded-2xl p-4"><p className="text-xs font-bold uppercase text-slate-500">Provider</p><p className="mt-1 font-black">{data?.provider.configured ? data.provider.provider : 'Not configured'}</p><p className="mt-1 break-all text-xs text-slate-500">{data?.provider.configured ? data.provider.from : 'Configure a verified sender in server environment settings.'}</p></Card>
        <Card className="rounded-2xl p-4"><p className="text-xs font-bold uppercase text-slate-500">Newsletter opt-ins</p><p className="mt-1 text-2xl font-black">{data?.audienceCounts.newsletter ?? '—'}</p><p className="text-xs text-slate-500">Active subscribers, excluding bounces and complaints</p></Card>
        <Card className="rounded-2xl p-4"><p className="text-xs font-bold uppercase text-slate-500">Waitlist email opt-ins</p><p className="mt-1 text-2xl font-black">{data?.audienceCounts.waitlist ?? '—'}</p><p className="text-xs text-slate-500">Only members who consented to email updates</p></Card>
      </section>

      {!data?.provider.configured && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          Mail can only be sent after setting <code>RESEND_API_KEY</code> and <code>RESEND_FROM_EMAIL</code> on the server and verifying the sender domain in Resend.
        </div>
      )}
      {data?.provider.configured && !data.schedulerConfigured && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          Resend is ready for immediate sends, but scheduling is not configured. Set a 32+ character <code>EMAIL_CAMPAIGN_SCHEDULER_SECRET</code> in the app environment and the GitHub production environment before scheduling campaigns.
        </div>
      )}

      <Card className="rounded-2xl p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-xl font-black"><FolderOpen aria-hidden="true" size={20} />Drafts folder <span className="rounded-full bg-violet-100 px-2 py-0.5 text-sm text-violet-900">{data?.campaigns.filter(campaign => campaign.status === 'Draft').length || 0}</span></h2>
            <p className="mt-1 text-xs text-slate-500">Open a saved campaign to continue editing it. Saving again updates that draft instead of creating another copy.</p>
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => setDraftFolderOpen(open => !open)} className="rounded-xl">
              {draftFolderOpen ? 'Close folder' : 'Open folder'}
            </Button>
            <Button type="button" onClick={startNewCampaign} className="rounded-xl">New campaign</Button>
          </div>
        </div>
        {draftFolderOpen && (
          <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {(data?.campaigns || []).filter(campaign => campaign.status === 'Draft').map(campaign => (
              <div className="flex min-w-0 items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3" key={campaign.id}>
                <div className="min-w-0">
                  <p className="truncate font-bold">{campaign.email_subject || campaign.name}</p>
                  <p className="text-xs text-slate-500">Draft · updated {dateLabel(campaign.updated_at || campaign.created_at)}</p>
                </div>
                <Button type="button" variant="outline" className="shrink-0 rounded-lg" onClick={() => editDraft(campaign)}>Open draft</Button>
              </div>
            ))}
            {!loading && !data?.campaigns.some(campaign => campaign.status === 'Draft') && (
              <p className="rounded-xl border border-dashed border-slate-300 p-4 text-sm text-slate-500 sm:col-span-2 xl:col-span-3">No drafts saved yet. Compose a campaign and choose Save draft.</p>
            )}
          </div>
        )}
      </Card>

      <MailhouseFlowEditor
        onTestEmailChange={setTestEmail}
        testEmail={testEmail}
      />

      <section className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.05fr)_minmax(420px,0.95fr)]">
        <Card className="space-y-5 rounded-2xl p-5 sm:p-6">
          <div>
            <h2 className="text-xl font-black">Compose campaign</h2>
            <p className="mt-1 text-xs leading-5 text-slate-500">Promotional sends are checked against active consent, unsubscribe state, and the bounce/complaint suppression list at send time.</p>
            <p className="mt-2 rounded-lg bg-violet-50 p-3 text-xs leading-5 text-violet-950">
              You can save an incomplete design as a draft and test your current edits without saving. Before sending to your audience or scheduling, add a subject, headline, story, button text, an HTTPS button URL on the Online Bar domain, and your business postal address.
            </p>
          </div>
          <label className="block text-sm font-bold" htmlFor="mailhouse-campaign-test-email">
            Send a test of this campaign to
            <Input
              id="mailhouse-campaign-test-email"
              autoComplete="email"
              className="mt-2"
              maxLength={254}
              onChange={event => setTestEmail(event.target.value)}
              placeholder="you@example.com"
              type="email"
              value={testEmail}
            />
            <span className="mt-1 block text-xs font-normal leading-5 text-slate-500">
              This editable address receives only the test—not the audience campaign. The test is sent to Resend even while the draft is incomplete.
            </span>
          </label>
          <label className="block text-sm font-bold">Audience
            <select className="mt-2 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3" value={design.audience} onChange={event => {
              const audience = event.target.value as Design['audience'];
              setDesign(previous => ({
                ...previous,
                audience,
                tasteCategory: audience === 'taste'
                  ? MAILHOUSE_TASTE_CATEGORIES.find(category =>
                    (data?.tasteAudienceCounts[category] || 0) >= MAILHOUSE_MIN_INTEREST_AUDIENCE_SIZE
                  ) || ''
                  : ''
              }));
            }}>
              <option value="newsletter">Newsletter opt-ins ({data?.audienceCounts.newsletter ?? 0})</option>
              <option value="waitlist">Waitlist email opt-ins ({data?.audienceCounts.waitlist ?? 0})</option>
              <option disabled={!Object.values(data?.tasteAudienceCounts || {}).some(count =>
                typeof count === 'number' && count >= MAILHOUSE_MIN_INTEREST_AUDIENCE_SIZE
              )} value="taste">Taste interest (privacy-qualified)</option>
            </select>
          </label>
          {design.audience === 'taste' && (
            <label className="block text-sm font-bold">Customer interest
              <select className="mt-2 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3" required value={design.tasteCategory} onChange={event => update('tasteCategory', event.target.value as MailhouseTasteCategory)}>
                <option value="" disabled>Select an eligible interest</option>
                {MAILHOUSE_TASTE_CATEGORIES.map(category => {
                  const count = data?.tasteAudienceCounts[category];
                  return count ? <option key={category} value={category}>{category[0].toUpperCase() + category.slice(1)} ({count})</option> : null;
                })}
              </select>
              <span className="mt-1 block text-xs font-normal leading-5 text-slate-500">Includes only active newsletter opt-ins with analytics, personalization, and marketing consent. Groups smaller than {MAILHOUSE_MIN_INTEREST_AUDIENCE_SIZE} are hidden.</span>
            </label>
          )}
          {data?.tasteAudienceWarning && <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900" role="status">{data.tasteAudienceWarning}</p>}
          <Input maxLength={180} required value={design.subject} onChange={event => update('subject', event.target.value)} placeholder="Email subject" />
          <Input maxLength={200} value={design.previewText} onChange={event => update('previewText', event.target.value)} placeholder="Inbox preview text (optional)" />
          <Input maxLength={180} required value={design.headline} onChange={event => update('headline', event.target.value)} placeholder="Email headline" />
          <Textarea maxLength={4000} required rows={5} value={design.story} onChange={event => update('story', event.target.value)} placeholder="Write the campaign story. Separate paragraphs with a blank line." />
          <div className="grid gap-3 sm:grid-cols-2">
            <Input maxLength={240} value={design.offer} onChange={event => update('offer', event.target.value)} placeholder="Offer or message ribbon (optional)" />
            <Input maxLength={60} required value={design.ctaLabel} onChange={event => update('ctaLabel', event.target.value)} placeholder="Button text" />
          </div>
          <Input maxLength={1000} required type="url" value={design.ctaUrl} onChange={event => update('ctaUrl', event.target.value)} placeholder="Button URL (must be Online Bar HTTPS URL)" />
          <Input maxLength={1000} type="url" value={design.heroImageUrl} onChange={event => update('heroImageUrl', event.target.value)} placeholder="Hosted HTTPS hero image or animated GIF URL (optional)" />
          <Input maxLength={240} required value={design.businessAddress} onChange={event => update('businessAddress', event.target.value)} placeholder="Business postal address shown in the email footer" />
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-bold">Theme
              <select className="mt-2 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3" value={design.theme} onChange={event => update('theme', event.target.value as Design['theme'])}>
                {MAILHOUSE_CAMPAIGN_THEMES.map(theme => <option key={theme} value={theme}>{MAILHOUSE_CAMPAIGN_THEME_LABELS[theme]}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-2 self-end pb-3 text-sm font-semibold">
              <input checked={design.alcoholNotice} className="h-4 w-4 accent-amber-500" onChange={event => update('alcoholNotice', event.target.checked)} type="checkbox" />
              Include 18+ responsible-drinking notice
            </label>
          </div>
          <div>
            <div className="flex items-center justify-between gap-3">
              <div><h3 className="font-black">Live catalogue picks</h3><p className="text-xs text-slate-500">Choose up to 3 products; stock and prices are rechecked before sending.</p></div>
              <span className="text-xs font-bold text-slate-500">{design.productIds.length}/3 selected</span>
            </div>
            <label className="mt-3 block text-xs font-bold text-slate-600">
              Browse by product variety
              <select
                aria-label="Browse catalog products by category or subcategory"
                className="mt-1 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm"
                onChange={event => setProductVariety(event.target.value)}
                value={productVariety}
              >
                <option value="__all__">All available products ({data?.products.length || 0})</option>
                {productVarieties.map(variety => (
                  <option key={variety.value} value={variety.value}>{variety.label} ({variety.count})</option>
                ))}
              </select>
            </label>
            {selectedProducts.length > 0 && (
              <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3">
                <p className="text-xs font-bold text-amber-950">Selected for this campaign</p>
                <ul className="mt-2 space-y-2">
                  {selectedProducts.map(product => (
                    <li className="flex min-w-0 items-center justify-between gap-2 text-sm" key={product.id}>
                      <span className="min-w-0 truncate">{product.name}</span>
                      <button
                        aria-label={`Remove ${product.name} from campaign`}
                        className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-amber-900 hover:bg-amber-100"
                        onClick={() => toggleProduct(product.id)}
                        type="button"
                      >
                        <X aria-hidden="true" size={16} />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="mt-3 max-h-64 space-y-2 overflow-auto rounded-xl border border-slate-100 p-2">
              {filteredProducts.map(product => {
                const checked = design.productIds.includes(product.id);
                const variantPrices = Object.entries(product.variant_prices || {});
                const availableVariant = variantPrices.find(([size]) => Number(product.variant_stock?.[size] || 0) > 0);
                const price = availableVariant ? Number(availableVariant[1]) : product.price;
                const available = availableVariant ? Number(product.variant_stock?.[availableVariant[0]] || 0) : Number(product.stock || 0);
                const variety = [product.category?.trim(), product.sub_category?.trim()]
                  .filter((value, index, values) => Boolean(value) && values.indexOf(value) === index)
                  .join(' · ') || 'Product';
                return (
                  <label className={`flex cursor-pointer items-center gap-3 rounded-lg border p-3 ${checked ? 'border-amber-400 bg-amber-50' : 'border-slate-100'}`} key={product.id}>
                    <input checked={checked} className="h-4 w-4 accent-amber-500" disabled={!checked && design.productIds.length >= 3} onChange={() => toggleProduct(product.id)} type="checkbox" />
                    {product.image_url ? <Image alt="" className="h-12 w-12 rounded-lg object-cover" height={48} src={product.image_url} unoptimized width={48} /> : <span aria-hidden="true" className="grid h-12 w-12 place-items-center rounded-lg bg-slate-100">🍸</span>}
                    <span className="min-w-0 flex-1"><span className="block truncate font-bold text-slate-900">{product.name}</span><span className="text-xs text-slate-500">{variety} · {available} available</span></span>
                    <span className="whitespace-nowrap text-sm font-black">{money(price)}</span>
                  </label>
                );
              })}
              {!loading && !filteredProducts.length && <p className="p-4 text-sm text-slate-500">No in-stock products are available in this variety.</p>}
            </div>
          </div>
          <div className="flex flex-wrap gap-3 border-t border-slate-100 pt-4">
            <Button className="rounded-xl" disabled={busy} onClick={() => void submit('save_draft')} type="button"><Save className="mr-2" size={16} />Save draft</Button>
            <Button className="rounded-xl" disabled={busy || !data?.provider.configured || !testEmail.trim()} onClick={() => void submit('send_test')} type="button"><Mail className="mr-2" size={16} />Send campaign test</Button>
            <Button className="rounded-xl bg-amber-500 text-stone-950 hover:bg-amber-400" disabled={busy || !data?.provider.configured || loading || (design.audience === 'taste' && (
              !design.tasteCategory
              || (data?.tasteAudienceCounts[design.tasteCategory] || 0) < MAILHOUSE_MIN_INTEREST_AUDIENCE_SIZE
              || Boolean(data?.tasteAudienceWarning)
            ))} onClick={sendCampaign} type="button"><Send className="mr-2" size={16} />Send campaign now</Button>
          </div>
          <section aria-label="Recent test email delivery status" className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-black">Recent test emails</h3>
                <p className="text-xs leading-5 text-slate-600">Resend acceptance is not delivery confirmation. Refresh after sending; delivery events arrive through your Resend webhook. A delivered event means the recipient server accepted it, not that it is in the inbox.</p>
                <Link className="mt-1 inline-block text-xs font-bold text-violet-800 hover:underline" href="/lord/communications/email">Check webhook setup and Email Command Center</Link>
              </div>
              <Button className="rounded-lg" disabled={loading || busy} onClick={() => void load()} type="button" variant="outline">
                <RefreshCw aria-hidden="true" className={`mr-2 ${loading ? 'animate-spin' : ''}`} size={14} />Refresh status
              </Button>
            </div>
            {data?.testHistoryWarning && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900" role="status">{data.testHistoryWarning}</p>}
            <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
              {(data?.testMessages || []).map(message => (
                <article className="space-y-1 p-3" key={message.id}>
                  <p className="break-all text-sm font-bold">{message.recipient_email}</p>
                  <p className="text-xs text-slate-600">{message.subject} · {dateLabel(message.created_at)}</p>
                  <p className={`text-xs font-semibold ${['failed', 'bounced', 'complained'].includes(message.status) ? 'text-rose-700' : message.status === 'delivered' || message.status === 'opened' || message.status === 'clicked' ? 'text-emerald-700' : 'text-amber-800'}`}>
                    {testMessageStatusLabel(message.status)}
                  </p>
                  {message.provider_message_id && <p className="break-all text-[11px] text-slate-500">Resend message ID: <code>{message.provider_message_id}</code></p>}
                  {message.error_message && <p className="break-words text-xs text-rose-700">{message.error_message}</p>}
                </article>
              ))}
              {!loading && !data?.testMessages.length && <p className="p-3 text-sm text-slate-500">No test emails sent yet. Add your email above, then select “Send campaign test.”</p>}
            </div>
          </section>
          <div className="grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
            <label className="block text-sm font-bold">Schedule a one-time send
              <Input
                className="mt-2"
                onChange={event => setScheduleLocal(event.target.value)}
                type="datetime-local"
                value={scheduleLocal}
              />
              <span className="mt-1 block text-xs font-normal text-slate-500">
                Uses your local time ({Intl.DateTimeFormat().resolvedOptions().timeZone || 'local timezone'}). Choose 5 minutes to 90 days from now.
              </span>
            </label>
            <Button
              className="rounded-xl"
              disabled={busy || !data?.provider.configured || !data.schedulerConfigured || !scheduleLocal}
              onClick={scheduleCampaign}
              type="button"
              variant="outline"
            >
              <Clock3 aria-hidden="true" className="mr-2" size={16} />Schedule campaign
            </Button>
          </div>
          {busy && <p className="flex items-center gap-2 text-sm text-slate-600" role="status"><LoaderCircle className="animate-spin" size={16} />Connecting to the email provider and Supabase…</p>}
          <p className="text-xs leading-5 text-slate-500">When the scheduler is configured, scheduled sends are checked every 5 minutes. Each recipient is rechecked for current opt-in and suppression status before Resend is called.</p>
        </Card>

        <Card className="overflow-hidden rounded-2xl p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <div><h2 className="text-xl font-black">Inbox preview</h2><p className="text-xs text-slate-500">Animation is preview-only unless you provide a hosted animated GIF.</p></div>
            <Mail className="text-amber-600" size={20} aria-hidden="true" />
          </div>
          <div className="mx-auto mt-5 max-w-[600px] overflow-hidden rounded-xl border border-slate-200 shadow-sm">
            <div className="bg-slate-100 p-3 text-xs text-slate-600"><b>Online Bar</b> · {design.subject || 'Your subject line'}<p className="truncate text-slate-500">{design.previewText || 'Your inbox preview text will show here.'}</p></div>
            <div className="p-2" style={{ backgroundColor: palette.background }}>
              <article style={{ backgroundColor: palette.panel, color: palette.foreground }}>
                {design.offer && <div className="px-4 py-2 text-center text-xs font-black uppercase tracking-widest" style={{ backgroundColor: palette.accent, color: palette.buttonText }}>{design.offer}</div>}
                {design.heroImageUrl
                  ? <Image alt="" className="max-h-64 w-full object-cover" height={256} src={design.heroImageUrl} unoptimized width={600} />
                  : <div className="flex h-44 items-center justify-center overflow-hidden bg-gradient-to-br from-amber-300 via-orange-400 to-rose-600 text-7xl" aria-hidden="true"><span className="animate-[bounce_1.5s_ease-in-out_infinite]">🍸</span></div>}
                <div className="space-y-4 p-6">
                  <p className="text-xs font-bold uppercase tracking-widest" style={{ color: palette.muted }}>Hello, your pick is here.</p>
                  <h3 className="text-3xl font-black leading-tight">{design.headline || 'Your big headline goes here'}</h3>
                  <p className="whitespace-pre-line text-sm leading-6" style={{ color: palette.muted }}>{design.story || 'Write the story for your campaign and see it update here.'}</p>
                  {selectedProducts.map(product => <div className="flex items-center gap-3 rounded-xl bg-black/5 p-3" key={product.id}>
                    {product.image_url ? <Image alt="" className="h-16 w-16 rounded-lg object-cover" height={64} src={product.image_url} unoptimized width={64} /> : null}
                    <div><p className="font-black">{product.name}</p><p className="text-sm" style={{ color: palette.muted }}>{money(product.price)}</p></div>
                  </div>)}
                  <p className="text-center"><span className="inline-block rounded-lg px-5 py-3 font-black" style={{ backgroundColor: palette.accent, color: palette.buttonText }}>{design.ctaLabel || 'Button text'} →</span></p>
                  <p className="text-center text-[10px] leading-5" style={{ color: palette.muted }}>{design.alcoholNotice ? '18+ only. Please drink responsibly. ' : ''}You opted in to emails from Online Bar. Unsubscribe link is added individually.<br />{design.businessAddress || 'Your business postal address appears here.'}</p>
                </div>
              </article>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link className="text-xs font-bold text-violet-800 hover:underline" href="/lord/communications/automation">Review existing email automations</Link>
            <span className="text-xs text-slate-400">·</span>
            <Link className="text-xs font-bold text-violet-800 hover:underline" href="/lord/communications/email">Provider, suppression and delivery settings</Link>
          </div>
        </Card>
      </section>

      <Card className="space-y-4 rounded-2xl p-5 sm:p-6">
        <div>
          <h2 className="text-xl font-black">Waitlist account welcome template</h2>
          <p className="mt-1 text-xs leading-5 text-slate-500">Edit the copy sent when an opted-in waitlist member creates an account. Use {'{{firstName}}'} in the headline or message for their first name. The shop button always links to the Online Bar shop.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input maxLength={180} required value={welcomeTemplate.subject} onChange={event => updateWelcomeTemplate('subject', event.target.value)} placeholder="Email subject" aria-label="Welcome email subject" />
          <Input maxLength={200} required value={welcomeTemplate.previewText} onChange={event => updateWelcomeTemplate('previewText', event.target.value)} placeholder="Inbox preview text" aria-label="Welcome email preview text" />
        </div>
        <Input maxLength={180} required value={welcomeTemplate.headline} onChange={event => updateWelcomeTemplate('headline', event.target.value)} placeholder="Welcome headline" aria-label="Welcome email headline" />
        <Textarea maxLength={2000} required rows={3} value={welcomeTemplate.intro} onChange={event => updateWelcomeTemplate('intro', event.target.value)} placeholder="Welcome message" aria-label="Welcome email message" />
        <Textarea maxLength={1000} required rows={3} value={welcomeTemplate.giftMessage} onChange={event => updateWelcomeTemplate('giftMessage', event.target.value)} placeholder="Gift message" aria-label="Welcome email gift message" />
        <div className="grid gap-3 sm:grid-cols-2">
          <Input maxLength={60} required value={welcomeTemplate.ctaLabel} onChange={event => updateWelcomeTemplate('ctaLabel', event.target.value)} placeholder="Button label" aria-label="Welcome email button label" />
          <Input maxLength={240} required value={welcomeTemplate.footer} onChange={event => updateWelcomeTemplate('footer', event.target.value)} placeholder="Email footer" aria-label="Welcome email footer" />
        </div>
        <div><Button className="rounded-xl" disabled={busy} onClick={() => void saveWelcomeTemplate()} type="button"><Save className="mr-2" size={16} />Save welcome template</Button></div>
      </Card>

      <Card className="rounded-2xl p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="text-xl font-black">Campaign send status</h2><p className="max-w-3xl text-xs leading-5 text-slate-500">“Accepted by Resend” means Resend accepted the send request; it does not prove inbox delivery. Open a report to see each address, failures, and Resend message IDs.</p></div>
          <Link className="text-sm font-bold text-violet-800 hover:underline" href="/lord/communications/email">Open Email Command Center</Link>
        </div>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="border-b border-slate-100 text-xs uppercase text-slate-500"><tr><th className="py-3">Campaign</th><th>Status</th><th>Scheduled</th><th>Recipients</th><th>Accepted</th><th>Failed</th><th>Updated</th><th>Actions</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {(data?.campaigns || []).map(campaign => <tr key={campaign.id}>
                <td className="py-3 pr-3"><span className="font-bold">{campaign.email_subject || campaign.name}</span><span className="block text-xs text-slate-500">{campaign.name}</span></td>
                <td><span className={campaign.status === 'Failed' || campaign.status === 'Partial' ? 'font-bold text-rose-700' : campaign.status === 'Sent' ? 'font-bold text-emerald-700' : 'font-medium'}>{campaign.status}</span>{campaign.error_message && <span className="block max-w-48 truncate text-xs text-rose-700" title={campaign.error_message}>{campaign.error_message}</span>}</td>
                <td className="text-xs text-slate-600">{campaign.scheduled_at ? dateLabel(campaign.scheduled_at) : '—'}</td>
                <td>{campaign.recipient_count}</td>
                <td>{campaign.sent_count}</td>
                <td className={campaign.failed_count ? 'font-bold text-rose-700' : ''}>{campaign.failed_count}</td>
                <td className="text-xs text-slate-500">{dateLabel(campaign.updated_at || campaign.created_at)}</td>
                <td className="space-x-2 whitespace-nowrap">
                  {campaign.status === 'Draft' && campaign.design_config && <button className="font-bold text-violet-800 hover:underline" onClick={() => editDraft(campaign)} type="button">Open</button>}
                  {campaign.status === 'Scheduled' && <button className="font-bold text-rose-700 hover:underline" disabled={busy} onClick={() => void cancelScheduledCampaign(campaign.id)} type="button">Cancel</button>}
                  {(campaign.sent_count > 0 || campaign.failed_count > 0 || ['Sent', 'Partial', 'Failed'].includes(campaign.status)) && <button className="font-bold text-violet-800 hover:underline" onClick={() => void loadCampaignReport(campaign.id)} type="button">View report</button>}
                </td>
              </tr>)}
              {!loading && !data?.campaigns.length && <tr><td className="py-8 text-center text-slate-500" colSpan={8}>No saved or sent Mailhouse campaigns yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
      {reportError && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800" role="alert">{reportError}</p>}
      {reportLoading && <p className="flex items-center gap-2 text-sm text-slate-600" role="status"><LoaderCircle className="animate-spin" size={16} />Loading the recipient send report…</p>}
      {report && (
        <Card className="space-y-4 rounded-2xl p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-xl font-black">Send report · {report.campaign.email_subject || report.campaign.name}</h2>
              <p className="mt-1 text-xs text-slate-500">{report.campaign.status} · {report.campaign.sent_count} accepted by Resend · {report.campaign.failed_count} failed · {report.total} recipient record(s)</p>
              <p className="mt-1 text-xs text-slate-500">Resend acceptance is not confirmation that a message reached the recipient’s inbox.</p>
            </div>
            <Button className="rounded-xl" onClick={() => setReport(null)} type="button" variant="outline">Close report</Button>
          </div>
          {report.campaign.error_message && <p className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{report.campaign.error_message}</p>}
          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
            {report.deliveries.map(delivery => (
              <div className="grid gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_auto]" key={delivery.id}>
                <div className="min-w-0">
                  <p className="break-all font-semibold">{delivery.recipient_email || 'Unknown recipient'}</p>
                  {delivery.provider_message_id && <p className="mt-1 break-all text-xs text-slate-500">Resend message ID: <code>{delivery.provider_message_id}</code></p>}
                  {delivery.provider_delivery_status && <p className="mt-1 text-xs font-semibold text-violet-800">{providerEventLabel(delivery.provider_delivery_status)}{delivery.provider_updated_at ? ` · ${dateLabel(delivery.provider_updated_at)}` : ''}</p>}
                  {delivery.error_message && <p className="mt-1 break-words text-xs text-rose-700">{delivery.error_message}</p>}
                  <p className="mt-1 text-[11px] text-slate-400">{dateLabel(delivery.created_at)}</p>
                </div>
                <span className={`font-bold ${delivery.status === 'sent' ? 'text-emerald-700' : 'text-rose-700'}`}>
                  {delivery.status === 'sent' ? 'Accepted by Resend' : 'Failed'}
                </span>
              </div>
            ))}
            {!report.deliveries.length && <p className="p-4 text-sm text-slate-500">No per-recipient delivery attempts are recorded for this campaign.</p>}
          </div>
          <div className="flex items-center justify-between">
            <Button disabled={reportLoading || report.page === 0} onClick={() => void loadCampaignReport(report.campaign.id, report.page - 1)} type="button" variant="outline">Previous</Button>
            <span className="text-xs text-slate-500">Page {report.page + 1} of {Math.max(1, Math.ceil(report.total / report.pageSize))}</span>
            <Button disabled={reportLoading || (report.page + 1) * report.pageSize >= report.total} onClick={() => void loadCampaignReport(report.campaign.id, report.page + 1)} type="button" variant="outline">Next</Button>
          </div>
        </Card>
      )}
    </main>
  );
}
