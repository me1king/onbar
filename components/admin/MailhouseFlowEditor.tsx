'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, LoaderCircle, Mail, Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  MAILHOUSE_EMAIL_FLOWS,
  MAILHOUSE_EMAIL_FONT_FAMILIES,
  createDefaultMailhouseEmailFlowTemplates,
  renderMailhouseEmailFlow,
  type MailhouseEmailFlowId,
  type MailhouseEmailFlowTemplate,
  type MailhouseEmailFlowTemplates
} from '@/lib/mailhouseEmailFlows';
import {
  MAILHOUSE_CAMPAIGN_PALETTES,
  MAILHOUSE_CAMPAIGN_THEMES,
  MAILHOUSE_CAMPAIGN_THEME_LABELS,
  type MailhouseCampaignTheme
} from '@/lib/mailhouseThemes';

type FlowResponse = {
  flows: typeof MAILHOUSE_EMAIL_FLOWS;
  templates: MailhouseEmailFlowTemplates;
  error?: string;
};

const SAMPLE_EMAIL = {
  subject: 'Sample message',
  text: 'This is example content from the selected email flow. Keep {{content}} in your template to retain order details and secure links.',
  html: '<p style="margin:0 0 12px">This is example content from the selected email flow.</p><p>Keep the <strong>{{content}}</strong> token to retain order details and secure links.</p>'
};

export default function MailhouseFlowEditor({
  testEmail,
  onTestEmailChange
}: {
  testEmail: string;
  onTestEmailChange: (value: string) => void;
}) {
  const [templates, setTemplates] = useState<MailhouseEmailFlowTemplates>(createDefaultMailhouseEmailFlowTemplates);
  const [selectedFlowId, setSelectedFlowId] = useState<MailhouseEmailFlowId>('customer_welcome');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/admin/email-studio/flows', { cache: 'no-store' });
      const result = await response.json() as FlowResponse;
      if (!response.ok || !result.templates || !result.flows) {
        throw new Error(result.error || 'Mailhouse email flows could not be loaded.');
      }
      setTemplates(result.templates);
    } catch (cause) {
      console.error('[MailhouseFlows] Could not load email flows:', cause);
      setError(cause instanceof Error ? cause.message : 'Mailhouse email flows could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const flow = MAILHOUSE_EMAIL_FLOWS.find(item => item.id === selectedFlowId) || MAILHOUSE_EMAIL_FLOWS[0];
  const template = templates[selectedFlowId];
  const preview = useMemo(
    () => renderMailhouseEmailFlow(template, SAMPLE_EMAIL, true),
    [template]
  );

  function update<K extends keyof MailhouseEmailFlowTemplate>(key: K, value: MailhouseEmailFlowTemplate[K]) {
    setTemplates(previous => ({
      ...previous,
      [selectedFlowId]: { ...previous[selectedFlowId], [key]: value }
    }));
  }

  function updateColor(key: keyof MailhouseEmailFlowTemplate['colors'], value: string) {
    setTemplates(previous => ({
      ...previous,
      [selectedFlowId]: {
        ...previous[selectedFlowId],
        theme: 'custom',
        colors: { ...previous[selectedFlowId].colors, [key]: value }
      }
    }));
  }

  function updateTheme(value: string) {
    if (value === 'custom') {
      update('theme', 'custom');
      return;
    }
    const theme = value as MailhouseCampaignTheme;
    setTemplates(previous => ({
      ...previous,
      [selectedFlowId]: {
        ...previous[selectedFlowId],
        theme,
        colors: { ...MAILHOUSE_CAMPAIGN_PALETTES[theme] }
      }
    }));
  }

  async function save() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/admin/email-studio/flows', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ flowId: selectedFlowId, template })
      });
      const result = await response.json() as { template?: MailhouseEmailFlowTemplate; error?: string };
      if (!response.ok || !result.template) throw new Error(result.error || 'Mailhouse email flow could not be saved.');
      setTemplates(previous => ({ ...previous, [selectedFlowId]: result.template as MailhouseEmailFlowTemplate }));
      setNotice(`${flow.label} saved${template.enabled ? ' and applied to live emails' : ' as a draft; current emails are unchanged'}.`);
    } catch (cause) {
      console.error('[MailhouseFlows] Could not save email flow:', cause);
      setError(cause instanceof Error ? cause.message : 'Mailhouse email flow could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  async function sendTest() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/admin/email-studio/flows', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ flowId: selectedFlowId, template, testEmail })
      });
      const result = await response.json() as {
        sent?: boolean;
        provider?: string;
        messageId?: string;
        destination?: string;
        error?: string;
      };
      if (!response.ok || !result.sent) throw new Error(result.error || 'Mailhouse flow test could not be sent.');
      setNotice(`${result.provider || 'Resend'} accepted the test email for ${result.destination || testEmail}.${result.messageId ? ` Message ID: ${result.messageId}.` : ''} Check Email Command Center for delivery events.`);
    } catch (cause) {
      console.error('[MailhouseFlows] Flow test failed:', cause);
      setError(cause instanceof Error ? cause.message : 'Mailhouse flow test could not be sent.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="space-y-5 rounded-2xl p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-black uppercase tracking-[0.18em] text-violet-700">Transactional flow builder</p>
          <h2 className="mt-1 text-xl font-black">Design every email flow</h2>
          <p className="mt-1 max-w-3xl text-xs leading-5 text-slate-600">
            Edit categorized customer, order/payment, support, rider, merchant, partner and ticket emails. Changes apply only when enabled; campaign broadcasts keep using the campaign builder below.
          </p>
        </div>
        {loading && <span className="flex items-center gap-2 text-xs text-slate-500" role="status"><LoaderCircle size={14} className="animate-spin" />Loading saved flows…</span>}
      </div>

      {error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">{error}</div>}
      {notice && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900"><CheckCircle2 className="mr-2 inline" size={16} />{notice}</div>}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.05fr)_minmax(360px,0.95fr)]">
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-bold">Email flow
              <select
                className="mt-2 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3"
                onChange={event => setSelectedFlowId(event.target.value as MailhouseEmailFlowId)}
                value={selectedFlowId}
              >
                {[...new Set(MAILHOUSE_EMAIL_FLOWS.map(item => item.category))].map(category => (
                  <optgroup key={category} label={category}>
                    {MAILHOUSE_EMAIL_FLOWS.filter(item => item.category === category).map(item => (
                      <option key={item.id} value={item.id}>{item.label}</option>
                    ))}
                  </optgroup>
                ))}
              </select>
              <span className="mt-1 block text-xs font-normal text-slate-500">{flow.description}</span>
            </label>
            <label className="flex min-h-11 items-center gap-3 rounded-xl border border-slate-200 bg-white p-3 text-sm font-semibold">
              <input
                checked={template.enabled}
                className="h-4 w-4 accent-violet-700"
                onChange={event => update('enabled', event.target.checked)}
                type="checkbox"
              />
              Apply this copy and design to live emails
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-bold">Subject override
              <Input maxLength={180} className="mt-2" onChange={event => update('subject', event.target.value)} placeholder="Blank keeps the system subject" value={template.subject} />
            </label>
            <label className="block text-sm font-bold">Inbox preview text
              <Input maxLength={240} className="mt-2" onChange={event => update('previewText', event.target.value)} placeholder="Optional preheader" value={template.previewText} />
            </label>
          </div>
          <label className="block text-sm font-bold">Headline
            <Input maxLength={180} className="mt-2" onChange={event => update('headline', event.target.value)} placeholder="Optional email headline" value={template.headline} />
          </label>
          <label className="block text-sm font-bold">Introduction
            <Textarea maxLength={4000} className="mt-2" onChange={event => update('intro', event.target.value)} placeholder="Add an introduction above the existing message" rows={3} value={template.intro} />
          </label>
          <label className="block text-sm font-bold">Message body
            <Textarea maxLength={12000} className="mt-2 font-mono text-xs" onChange={event => update('body', event.target.value)} rows={7} value={template.body} />
            <span className="mt-1 block text-xs font-normal leading-5 text-slate-500">Use <code>{'{{content}}'}</code> to retain the live order, payment, application or secure-link details. Plain text and HTTPS URLs are supported. Remove the token only if you intend to replace the system message.</span>
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-bold">Button label
              <Input maxLength={80} className="mt-2" onChange={event => update('ctaLabel', event.target.value)} placeholder="Optional call-to-action" value={template.ctaLabel} />
            </label>
            <label className="block text-sm font-bold">Button HTTPS URL
              <Input maxLength={1000} className="mt-2" onChange={event => update('ctaUrl', event.target.value)} placeholder="https://…" type="url" value={template.ctaUrl} />
            </label>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-bold">Hero image HTTPS URL
              <Input maxLength={1000} className="mt-2" onChange={event => update('imageUrl', event.target.value)} placeholder="Optional hosted image" type="url" value={template.imageUrl} />
            </label>
            <label className="block text-sm font-bold">Footer
              <Input maxLength={1000} className="mt-2" onChange={event => update('footer', event.target.value)} placeholder="Optional sign-off or compliance notice" value={template.footer} />
            </label>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <h3 className="font-black">Style and texture</h3>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <label className="block text-xs font-bold">Theme
                <select className="mt-1 min-h-10 w-full rounded-lg border border-slate-200 bg-white px-2" onChange={event => updateTheme(event.target.value)} value={template.theme}>
                  {MAILHOUSE_CAMPAIGN_THEMES.map(theme => <option key={theme} value={theme}>{MAILHOUSE_CAMPAIGN_THEME_LABELS[theme]}</option>)}
                  <option value="custom">Custom colors</option>
                </select>
              </label>
              <label className="block text-xs font-bold">Font
                <select className="mt-1 min-h-10 w-full rounded-lg border border-slate-200 bg-white px-2" onChange={event => update('fontFamily', event.target.value as MailhouseEmailFlowTemplate['fontFamily'])} value={template.fontFamily}>
                  {MAILHOUSE_EMAIL_FONT_FAMILIES.map(font => <option key={font} value={font}>{font}</option>)}
                </select>
              </label>
              <label className="block text-xs font-bold">Background texture
                <select className="mt-1 min-h-10 w-full rounded-lg border border-slate-200 bg-white px-2" onChange={event => update('backgroundStyle', event.target.value as MailhouseEmailFlowTemplate['backgroundStyle'])} value={template.backgroundStyle}>
                  <option value="solid">Solid color</option>
                  <option value="gradient">Soft gradient</option>
                </select>
              </label>
            </div>
            <label className="mt-3 block text-xs font-bold">Content padding: {template.padding}px
              <input className="mt-2 w-full accent-violet-700" max={48} min={16} onChange={event => update('padding', Number(event.target.value))} step={4} type="range" value={template.padding} />
            </label>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
              {([
                ['background', 'Page background'],
                ['panel', 'Email panel'],
                ['foreground', 'Main text'],
                ['muted', 'Secondary text'],
                ['accent', 'Accent'],
                ['buttonText', 'Button text']
              ] as const).map(([key, label]) => (
                <label className="flex items-center gap-2 text-xs font-semibold" key={key}>
                  <input aria-label={label} className="h-9 w-10 cursor-pointer rounded border border-slate-300 bg-white p-1" onChange={event => updateColor(key, event.target.value)} type="color" value={template.colors[key]} />
                  {label}
                </label>
              ))}
            </div>
          </div>

          <label className="block text-sm font-bold">Test recipient email
            <Input autoComplete="email" className="mt-2 max-w-md" onChange={event => onTestEmailChange(event.target.value)} placeholder="you@example.com" type="email" value={testEmail} />
            <span className="mt-1 block text-xs font-normal text-slate-500">This address is shared with the campaign test button below.</span>
          </label>
          <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-4">
            <Button className="rounded-xl" disabled={busy || loading} onClick={() => void save()} type="button">
              {busy ? <LoaderCircle className="mr-2 animate-spin" size={16} /> : <Save className="mr-2" size={16} />}Save flow
            </Button>
            <Button className="rounded-xl" disabled={busy || loading || !testEmail} onClick={() => void sendTest()} type="button" variant="outline">
              {busy ? <LoaderCircle className="mr-2 animate-spin" size={16} /> : <Mail className="mr-2" size={16} />}Send flow test
            </Button>
          </div>
        </div>

        <div className="space-y-2">
          <div>
            <h3 className="font-black">Live preview · {flow.label}</h3>
            <p className="text-xs leading-5 text-slate-500">Preview is isolated and does not send or change a live email.</p>
          </div>
          <iframe
            className="h-[640px] w-full rounded-xl border border-slate-200 bg-white"
            sandbox=""
            srcDoc={preview.html}
            title={`${flow.label} email preview`}
          />
        </div>
      </div>
    </Card>
  );
}
