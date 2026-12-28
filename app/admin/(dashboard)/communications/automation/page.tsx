'use client';

import { useEffect, useMemo, useState } from 'react';
import { Bell, Check, Loader2, Mail, MessageCircle, MessageSquareText, RefreshCcw, Save, Search, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { getSmsSegments } from '@/lib/smsSegments';
import {
  CUSTOMER_NOTIFICATION_CHANNELS,
  CUSTOMER_NOTIFICATION_STATUSES,
  DEFAULT_CUSTOMER_NOTIFICATION_CONFIG,
  type CustomerNotificationChannel,
  type CustomerNotificationConfig,
  type CustomerNotificationStatus
} from '@/lib/customerMessaging';
import { renderCustomerOrderEmail } from '@/lib/customerOrderEmail';
import { cn } from '@/lib/utils';

interface MessagingCustomer {
  key: string;
  name: string;
  email: string;
  phone: string;
  latestOrderId: number;
  channels: CustomerNotificationChannel[] | null;
}

interface MessageDelivery {
  id: number;
  order_id: number;
  notification_status: string;
  channel: CustomerNotificationChannel;
  delivery_status: 'sending' | 'sent' | 'failed';
  error_message: string | null;
  provider_delivery_status?: string | null;
  provider_updated_at?: string | null;
  created_at: string;
  customer?: { name: string; email: string; phone: string } | null;
}

type ProviderReadiness = Record<CustomerNotificationChannel, boolean>;

const channelLabels: Record<CustomerNotificationChannel, string> = {
  email: 'Email',
  whatsapp: 'WhatsApp',
  sms: 'SMS',
  push: 'Web Push'
};
const channelIcons: Record<CustomerNotificationChannel, typeof Bell> = {
  email: Mail,
  whatsapp: MessageCircle,
  sms: MessageSquareText,
  push: Bell
};

function getDefaultChannels(config: CustomerNotificationConfig) {
  return CUSTOMER_NOTIFICATION_CHANNELS.filter(channel =>
    CUSTOMER_NOTIFICATION_STATUSES.some(status => config[status].enabled && config[status].channels.includes(channel))
  );
}

const sampleVariables: Record<string, string> = {
  name: 'Amani',
  orderId: '1042',
  status: 'Out for Delivery',
  trackingUrl: 'https://onlinebar.co.ke/track?id=1042',
  customer_name: 'Amani',
  order_id: '1042',
  total: 'KES 1,100.00',
  rider_name: 'Kiptoo',
  rider_phone: '+254712345678',
  payment_method: 'M-Pesa',
  payment_receipt: 'QWE123456',
  tracking_link: 'https://onlinebar.co.ke/track?id=1042'
};
function renderSample(template: string) {
  return template.replace(/\{([a-zA-Z_]+)\}/g, (match, key: string) => sampleVariables[key] ?? match);
}

export default function CustomerMessagingAutomationPage() {
  const [config, setConfig] = useState<CustomerNotificationConfig>(DEFAULT_CUSTOMER_NOTIFICATION_CONFIG);
  const [customers, setCustomers] = useState<MessagingCustomer[]>([]);
  const [deliveries, setDeliveries] = useState<MessageDelivery[]>([]);
  const [providers, setProviders] = useState<ProviderReadiness>({
    email: false,
    whatsapp: false,
    sms: false,
    push: false
  });
  const [draftChannels, setDraftChannels] = useState<Record<string, CustomerNotificationChannel[]>>({});
  const [search, setSearch] = useState('');
  const [testEmail, setTestEmail] = useState('');
  const [testPhone, setTestPhone] = useState('');
  const [loading, setLoading] = useState(true);
  const [savingConfig, setSavingConfig] = useState(false);
  const [savingCustomer, setSavingCustomer] = useState<string | null>(null);
  const [sendingTest, setSendingTest] = useState<string | null>(null);
  const [testNotice, setTestNotice] = useState<{ error: boolean; text: string } | null>(null);
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const response = await fetch('/api/admin/customer-messaging', { cache: 'no-store' });
      const result = await response.json() as {
        error?: string;
        config?: CustomerNotificationConfig;
        customers?: MessagingCustomer[];
        deliveries?: MessageDelivery[];
        providers?: ProviderReadiness;
      };
      if (!response.ok) throw new Error(result.error || 'Could not load messaging settings.');
      const loadedConfig = result.config || DEFAULT_CUSTOMER_NOTIFICATION_CONFIG;
      const defaultChannels = getDefaultChannels(loadedConfig);
      setConfig(loadedConfig);
      setCustomers(result.customers || []);
      setDeliveries(result.deliveries || []);
      setProviders(result.providers || { email: false, whatsapp: false, sms: false, push: false });
      setDraftChannels(Object.fromEntries((result.customers || []).map(customer => [
        customer.key,
        customer.channels || defaultChannels
      ])));
      setNotice(null);
    } catch (error) {
      setNotice({ error: true, text: error instanceof Error ? error.message : 'Could not load messaging settings.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const filteredCustomers = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return customers;
    return customers.filter(customer =>
      customer.name.toLowerCase().includes(query)
      || customer.email.toLowerCase().includes(query)
      || customer.phone.toLowerCase().includes(query)
    );
  }, [customers, search]);
  const filteredDeliveries = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return deliveries;
    return deliveries.filter(delivery =>
      String(delivery.order_id).includes(query)
      || delivery.customer?.name.toLowerCase().includes(query)
      || delivery.customer?.email.toLowerCase().includes(query)
      || delivery.customer?.phone.includes(query)
    );
  }, [deliveries, search]);

  const saveConfig = async () => {
    setSavingConfig(true);
    try {
      const response = await fetch('/api/admin/customer-messaging', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Could not save message templates.');
      const defaultChannels = getDefaultChannels(config);
      setDraftChannels(current => Object.fromEntries(customers.map(customer => [
        customer.key,
        customer.channels || defaultChannels || current[customer.key]
      ])));
      setNotice({ error: false, text: 'Automation rules and message templates saved.' });
    } catch (error) {
      setNotice({ error: true, text: error instanceof Error ? error.message : 'Could not save message templates.' });
    } finally {
      setSavingConfig(false);
    }
  };

  const sendTest = async (status: CustomerNotificationStatus, channel: CustomerNotificationChannel) => {
    if (channel === 'push') {
      setTestNotice({ error: true, text: 'Enable delivery push alerts from your signed-in customer profile to test this device.' });
      return;
    }
    const key = `${status}:${channel}`;
    setSendingTest(key);
    setTestNotice(null);
    try {
      const rule = config[status];
      const response = await fetch('/api/admin/customer-messaging/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel,
          subject: renderSample(rule.subject),
          message: renderSample(rule.message),
          status,
          emailDesign: {
            emailHeadline: renderSample(rule.emailHeadline),
            emailButtonLabel: rule.emailButtonLabel,
            emailAccentColor: rule.emailAccentColor
          },
          email: testEmail,
          phone: testPhone
        })
      });
      const result = await response.json() as {
        error?: string;
        destination?: string;
        provider?: string;
        messageId?: string;
      };
      if (!response.ok) throw new Error(result.error || 'Test message could not be sent.');
      setTestNotice({
        error: false,
        text: channel === 'email'
          ? `${result.provider || 'Resend'} accepted the test email${result.destination ? ` for ${result.destination}` : ''}.${result.messageId ? ` Message ID: ${result.messageId}.` : ''}`
          : `Test sent through ${channelLabels[channel]}${result.destination ? ` to ${result.destination}` : ''}.`
      });
      const testDelivery: MessageDelivery = {
        id: -Date.now(),
        order_id: 0,
        notification_status: `Test · ${status}`,
        channel,
        delivery_status: 'sent',
        error_message: null,
        created_at: new Date().toISOString(),
        customer: { name: 'Test recipient', email: channel === 'email' ? result.destination || '' : '', phone: channel !== 'email' ? result.destination || '' : '' }
      };
      setDeliveries(current => [testDelivery, ...current].slice(0, 100));
    } catch (error) {
      setTestNotice({ error: true, text: error instanceof Error ? error.message : 'Test message could not be sent.' });
    } finally {
      setSendingTest(null);
    }
  };

  const saveCustomer = async (customer: MessagingCustomer) => {
    setSavingCustomer(customer.key);
    try {
      const response = await fetch('/api/admin/customer-messaging', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: customer.email,
          phone: customer.phone,
          channels: draftChannels[customer.key] || []
        })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Could not save this customer’s channels.');
      setCustomers(current => current.map(item => item.key === customer.key
        ? { ...item, channels: draftChannels[customer.key] || [] }
        : item));
      setNotice({ error: false, text: `Channels saved for ${customer.name}.` });
    } catch (error) {
      setNotice({ error: true, text: error instanceof Error ? error.message : 'Could not save customer channels.' });
    } finally {
      setSavingCustomer(null);
    }
  };

  const toggleCustomerChannel = (key: string, channel: CustomerNotificationChannel) => {
    setDraftChannels(current => {
      const selected = current[key] || [];
      return {
        ...current,
        [key]: selected.includes(channel)
          ? selected.filter(item => item !== channel)
          : [...selected, channel]
      };
    });
  };

  const retryDelivery = async (delivery: MessageDelivery) => {
    const key = `${delivery.order_id}:${delivery.notification_status}:${delivery.channel}`;
    setSendingTest(`retry:${key}`);
    setTestNotice(null);
    try {
      const response = await fetch('/api/admin/notify-customer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: delivery.order_id,
          status: delivery.notification_status,
          retryChannel: delivery.channel
        })
      });
      const result = await response.json() as { error?: string; results?: Array<{ status: string; error?: string }> };
      if (!response.ok) throw new Error(result.error || result.results?.find(item => item.error)?.error || 'Retry failed.');
      setTestNotice({ error: false, text: `Retry requested for order #${delivery.order_id} via ${channelLabels[delivery.channel]}.` });
      await load();
    } catch (error) {
      setTestNotice({ error: true, text: error instanceof Error ? error.message : 'Retry failed.' });
    } finally {
      setSendingTest(null);
    }
  };

  return (
    <div className="min-h-screen space-y-8 bg-slate-50 p-4 pb-40 text-left sm:p-8">
      <header className="flex flex-col justify-between gap-5 border-b border-slate-200 pb-8 sm:flex-row sm:items-end">
        <div>
          <div className="mb-3 flex items-center gap-2 text-amber-700">
            <Send className="h-4 w-4" />
            <span className="text-[10px] font-black uppercase tracking-[0.25em]">Order communications</span>
          </div>
          <h1 className="text-4xl font-black uppercase tracking-tighter text-foreground">Messaging Center</h1>
          <p className="mt-2 max-w-2xl text-sm text-slate-500">
            Set what customers receive after payment, dispatch and delivery, then choose each customer’s channels.
          </p>
        </div>
        <Button variant="outline" onClick={() => void load()} disabled={loading} className="h-11 rounded-xl bg-white">
          <RefreshCcw className={cn('mr-2 h-4 w-4', loading && 'animate-spin')} /> Refresh
        </Button>
      </header>

      {notice && (
        <div className={cn(
          'rounded-xl border p-4 text-sm font-semibold',
          notice.error ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-emerald-200 bg-emerald-50 text-emerald-800'
        )}>{notice.text}</div>
      )}

      {testNotice && (
        <div role={testNotice.error ? 'alert' : 'status'} className={cn(
          'rounded-xl border p-4 text-sm font-semibold',
          testNotice.error ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-emerald-200 bg-emerald-50 text-emerald-800'
        )}>{testNotice.text}</div>
      )}

      <Card className="space-y-4 rounded-3xl border-slate-200 bg-white p-5 shadow-sm sm:p-7">
        <div>
          <h2 className="text-xl font-black uppercase tracking-tight">Provider readiness and test destination</h2>
          <p className="mt-1 text-sm text-slate-500">Push alerts require the customer to opt in on their own device. Provider configuration alone does not subscribe customers.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {CUSTOMER_NOTIFICATION_CHANNELS.map(channel => {
            const Icon = channelIcons[channel];
            return (
              <div key={channel} className="flex items-center gap-3 rounded-xl border border-slate-200 p-3">
                <Icon className="h-5 w-5 text-amber-700" />
                <div>
                  <p className="text-sm font-bold">{channelLabels[channel]}</p>
                  <p className={`text-xs font-semibold ${providers[channel] ? 'text-emerald-700' : 'text-amber-700'}`}>
                    {providers[channel] ? 'Credentials present' : 'Credentials missing'}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-xs font-bold text-slate-700">
            Test email recipient (leave blank to use your admin email)
            <Input value={testEmail} onChange={event => setTestEmail(event.target.value)} placeholder="name@example.com" className="mt-1.5" autoComplete="email" type="email" />
          </label>
          <label className="block text-xs font-bold text-slate-700">
            Your phone for WhatsApp/SMS test messages
            <Input value={testPhone} onChange={event => setTestPhone(event.target.value)} placeholder="+254712345678" className="mt-1.5" autoComplete="tel" />
          </label>
        </div>
        <p className="text-xs text-slate-500">Test emails are sent only to the one address entered here and are marked [TEST]. No customer list or campaign audience is used.</p>
      </Card>

      <Card className="space-y-5 rounded-3xl border-slate-200 bg-white p-5 shadow-sm sm:p-7">
        <div>
          <h2 className="text-xl font-black uppercase tracking-tight">Order status messages</h2>
          <p className="mt-1 text-sm text-slate-500">
            Available variables: <code>{'{customer_name}'}</code>, <code>{'{order_id}'}</code>, <code>{'{total}'}</code>, <code>{'{rider_name}'}</code>, <code>{'{rider_phone}'}</code>, <code>{'{status}'}</code>, and <code>{'{tracking_link}'}</code>. Older <code>{'{name}'}</code>, <code>{'{orderId}'}</code>, and <code>{'{trackingUrl}'}</code> tokens still work.
          </p>
          <p className="mt-1 text-xs text-slate-500">Sample previews show all seven order states. Rider details appear when available; verified delivery receipts appear after handover. Delivery PINs are intentionally kept out of email.</p>
        </div>
        <div className="grid gap-4 xl:grid-cols-3">
          {CUSTOMER_NOTIFICATION_STATUSES.map(status => {
            const rule = config[status];
            return (
              <section key={status} className="space-y-4 rounded-2xl border border-slate-200 p-4">
                <div className="flex items-center justify-between gap-4">
                  <h3 className="font-black uppercase tracking-wide">{status}</h3>
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-bold">
                    <input
                      type="checkbox"
                      checked={rule.enabled}
                      onChange={event => setConfig(current => ({
                        ...current,
                        [status]: { ...current[status], enabled: event.target.checked }
                      }))}
                    />
                    Automated
                  </label>
                </div>
                <Input
                  aria-label={`${status} email subject`}
                  value={rule.subject}
                  maxLength={180}
                  onChange={event => setConfig(current => ({
                    ...current, [status]: { ...current[status], subject: event.target.value }
                  }))}
                  placeholder="Email subject"
                />
                <Textarea
                  aria-label={`${status} message`}
                  value={rule.message}
                  maxLength={2000}
                  rows={5}
                  onChange={event => setConfig(current => ({
                    ...current, [status]: { ...current[status], message: event.target.value }
                  }))}
                  placeholder="Message customers receive"
                />
                <div className="space-y-3 rounded-xl border border-slate-200 p-3">
                  <p className="text-[10px] font-black uppercase tracking-widest text-slate-500">Email look and feel</p>
                  <Input
                    aria-label={`${status} email headline`}
                    value={rule.emailHeadline}
                    maxLength={100}
                    onChange={event => setConfig(current => ({
                      ...current, [status]: { ...current[status], emailHeadline: event.target.value }
                    }))}
                    placeholder="Email headline"
                  />
                  <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
                    <label className="block text-xs font-semibold text-slate-600">
                      Email button label
                      <Input
                        aria-label={`${status} email button label`}
                        value={rule.emailButtonLabel}
                        maxLength={40}
                        onChange={event => setConfig(current => ({
                          ...current, [status]: { ...current[status], emailButtonLabel: event.target.value }
                        }))}
                        placeholder="Track my order"
                        className="mt-1"
                      />
                    </label>
                    <label className="flex items-center gap-2 text-xs font-semibold text-slate-600">
                      Email color
                      <input
                        aria-label={`${status} email accent color`}
                        type="color"
                        value={rule.emailAccentColor}
                        onChange={event => setConfig(current => ({
                          ...current, [status]: { ...current[status], emailAccentColor: event.target.value }
                        }))}
                        className="h-10 w-14 cursor-pointer rounded-lg border border-slate-200 bg-white p-1"
                      />
                      <span className="font-mono text-[11px] uppercase">{rule.emailAccentColor}</span>
                    </label>
                  </div>
                </div>
                <div className="rounded-xl bg-slate-50 p-3">
                  <p className="text-[10px] font-black uppercase tracking-widest text-slate-500">Live sample preview</p>
                  {rule.channels.includes('email') && <p className="mt-2 text-xs font-semibold text-slate-700">Subject: {renderSample(rule.subject)}</p>}
                  <p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-800">{renderSample(rule.message)}</p>
                  {rule.channels.includes('email') && (
                    <iframe
                      title={`${status} email design preview`}
                      sandbox=""
                      srcDoc={renderCustomerOrderEmail({
                        headline: renderSample(rule.emailHeadline),
                        message: renderSample(rule.message),
                        buttonLabel: rule.emailButtonLabel,
                        accentColor: rule.emailAccentColor,
                        orderId: '1042',
                        total: 'KES 1,100.00',
                        status,
                        trackingUrl: sampleVariables.trackingUrl,
                        customerName: 'Amani',
                        createdAt: new Date('2026-03-08T19:15:00+03:00').toLocaleString('en-KE', { dateStyle: 'medium', timeStyle: 'short' }),
                        paymentMethod: 'M-Pesa',
                        paymentReference: 'QWE123456',
                        deliveryCost: 150,
                        riderName: ['Dispatched', 'Picked Up', 'Out for Delivery'].includes(status) ? 'Kiptoo' : undefined,
                        riderPhone: ['Dispatched', 'Picked Up', 'Out for Delivery'].includes(status) ? '+254712345678' : undefined,
                        eta: ['Dispatched', 'Picked Up', 'Out for Delivery'].includes(status) ? '8 mins' : undefined,
                        items: [
                          { name: 'Sparkling water', quantity: 2, unitPrice: 250 },
                          { name: 'Ginger beer', quantity: 1, unitPrice: 450 }
                        ]
                      })}
                      className="mt-4 h-[520px] w-full rounded-xl border border-slate-200 bg-white"
                    />
                  )}
                  {rule.channels.includes('sms') && (() => {
                    const count = getSmsSegments(renderSample(rule.smsMessage || rule.message));
                    return <p className="mt-2 text-[10px] font-bold text-slate-500">{count.encoding} · {count.units} units · {count.segments} SMS segment{count.segments === 1 ? '' : 's'} (estimate)</p>;
                  })()}
                </div>
                <fieldset className="space-y-2">
                  <legend className="text-[10px] font-black uppercase tracking-widest text-slate-500">Default channels</legend>
                  <div className="flex flex-wrap gap-3">
                    {CUSTOMER_NOTIFICATION_CHANNELS.map(channel => {
                      const Icon = channelIcons[channel];
                      return (
                        <label key={channel} className="flex cursor-pointer items-center gap-1.5 text-xs font-semibold">
                          <input
                            type="checkbox"
                            checked={rule.channels.includes(channel)}
                            onChange={event => setConfig(current => ({
                              ...current,
                              [status]: {
                                ...current[status],
                                channels: event.target.checked
                                  ? [...current[status].channels, channel]
                                  : current[status].channels.filter(item => item !== channel)
                              }
                            }))}
                          />
                          <Icon className="h-3.5 w-3.5" /> {channelLabels[channel]}
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
                <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
                  {CUSTOMER_NOTIFICATION_CHANNELS.map(channel => {
                    const Icon = channelIcons[channel];
                    const testKey = `${status}:${channel}`;
                    return (
                      <Button
                        key={channel}
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => void sendTest(status, channel)}
                        disabled={sendingTest !== null || !providers[channel] || channel === 'push' || (channel !== 'email' && !testPhone.trim())}
                        className="rounded-lg"
                        title={channel === 'push' ? 'Enable push alerts from your customer profile to test this device' : !providers[channel] ? `${channelLabels[channel]} provider credentials are missing` : undefined}
                      >
                        {sendingTest === testKey ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Icon className="mr-1 h-3.5 w-3.5" />}
                        Test {channelLabels[channel]}
                      </Button>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
        <div className="flex flex-col gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="max-w-2xl text-xs text-slate-500">
            Email uses Resend. WhatsApp uses Meta Cloud API. SMS uses Twilio. Add the provider credentials on the server before enabling a channel.
          </p>
          <Button onClick={() => void saveConfig()} disabled={savingConfig || loading} className="rounded-xl font-bold">
            {savingConfig ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save automation
          </Button>
        </div>
      </Card>

      <Card className="space-y-5 rounded-3xl border-slate-200 bg-white p-5 shadow-sm sm:p-7">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-xl font-black uppercase tracking-tight">Recent delivery log</h2>
            <p className="mt-1 text-sm text-slate-500">Latest 100 transactional order notifications, with recorded provider acceptance status.</p>
          </div>
          <Button variant="outline" onClick={() => void load()} disabled={loading} className="rounded-xl">
            <RefreshCcw className={cn('mr-2 h-4 w-4', loading && 'animate-spin')} /> Refresh log
          </Button>
        </div>
        {filteredDeliveries.length === 0 ? (
          <p className="rounded-xl bg-slate-50 p-5 text-center text-sm text-slate-500">No notification deliveries have been recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead className="border-b border-slate-200 text-[10px] uppercase tracking-wider text-slate-500">
                <tr><th className="px-3 py-2">Time</th><th className="px-3 py-2">Customer / order</th><th className="px-3 py-2">Event</th><th className="px-3 py-2">Channel</th><th className="px-3 py-2">Status / detail</th><th className="px-3 py-2">Action</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredDeliveries.map(delivery => (
                  <tr key={delivery.id}>
                    <td className="whitespace-nowrap px-3 py-3 text-slate-500">{new Date(delivery.created_at).toLocaleString('en-KE')}</td>
                    <td className="px-3 py-3">
                      <p className="font-bold text-slate-900">{delivery.customer?.name || 'Customer unavailable'}</p>
                      <p className="text-slate-500">Order #{delivery.order_id}</p>
                    </td>
                    <td className="px-3 py-3 font-semibold text-slate-700">{delivery.notification_status}</td>
                    <td className="px-3 py-3">{channelLabels[delivery.channel]}</td>
                    <td className="max-w-xs px-3 py-3">
                      <span className={cn(
                        'rounded-full px-2 py-1 text-[10px] font-black uppercase',
                        delivery.delivery_status === 'sent' ? 'bg-emerald-50 text-emerald-700'
                          : delivery.delivery_status === 'failed' ? 'bg-rose-50 text-rose-700'
                            : 'bg-amber-50 text-amber-700'
                      )}>{delivery.delivery_status}</span>
                      {delivery.provider_delivery_status && (
                        <p className="mt-1 text-[10px] font-semibold text-slate-600">
                          Provider: {delivery.provider_delivery_status.replace('email.', '')}
                          {delivery.provider_updated_at ? ` · ${new Date(delivery.provider_updated_at).toLocaleString('en-KE')}` : ''}
                        </p>
                      )}
                      {delivery.error_message && <p className="mt-1 break-words text-[10px] leading-4 text-rose-700">{delivery.error_message}</p>}
                    </td>
                    <td className="px-3 py-3">
                      {delivery.delivery_status === 'failed' && delivery.order_id > 0 && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={sendingTest !== null}
                          onClick={() => void retryDelivery(delivery)}
                          className="rounded-lg"
                        >
                          {sendingTest === `retry:${delivery.order_id}:${delivery.notification_status}:${delivery.channel}`
                            ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                            : <Send className="mr-1 h-3.5 w-3.5" />}
                          Retry
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-[11px] leading-5 text-slate-500">“Sent” means the provider accepted the request; delivery receipts, read state, provider IDs, message cost, and balance monitoring require provider callback support and are not currently recorded.</p>
      </Card>

      <Card className="space-y-5 rounded-3xl border-slate-200 bg-white p-5 shadow-sm sm:p-7">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <h2 className="text-xl font-black uppercase tracking-tight">Customer channel preferences</h2>
            <p className="mt-1 text-sm text-slate-500">
              A customer’s selection overrides the default channels for every enabled order update. Clear every box to opt them out.
            </p>
          </div>
          <div className="relative w-full sm:max-w-sm">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input value={search} onChange={event => setSearch(event.target.value)} className="pl-9" placeholder="Find a customer" />
          </div>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm font-semibold text-slate-500">
            <Loader2 className="h-5 w-5 animate-spin" /> Loading recent order customers...
          </div>
        ) : filteredCustomers.length === 0 ? (
          <p className="rounded-2xl bg-slate-50 p-8 text-center text-sm text-slate-500">
            No order customers found. Customers appear here after placing an order.
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredCustomers.map(customer => (
              <div key={customer.key} className="flex flex-col gap-4 py-5 lg:flex-row lg:items-center lg:justify-between">
                <div className="min-w-0">
                  <p className="font-bold text-slate-900">{customer.name}</p>
                  <p className="mt-1 break-all text-xs text-slate-500">
                    {[customer.email, customer.phone].filter(Boolean).join(' · ') || 'No delivery contact'}
                  </p>
                  <p className="mt-1 text-[10px] font-bold uppercase tracking-widest text-slate-400">
                    Latest order #{customer.latestOrderId}
                    {customer.channels === null && ' · Using defaults'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  {CUSTOMER_NOTIFICATION_CHANNELS.map(channel => {
                    const Icon = channelIcons[channel];
                    return (
                      <label key={channel} className="flex cursor-pointer items-center gap-1.5 text-xs font-semibold">
                        <input
                          type="checkbox"
                          checked={(draftChannels[customer.key] || []).includes(channel)}
                          onChange={() => toggleCustomerChannel(customer.key, channel)}
                        />
                        <Icon className="h-4 w-4" /> {channelLabels[channel]}
                      </label>
                    );
                  })}
                  <Button
                    size="sm"
                    variant={customer.channels && JSON.stringify(customer.channels) === JSON.stringify(draftChannels[customer.key]) ? 'outline' : 'default'}
                    onClick={() => void saveCustomer(customer)}
                    disabled={savingCustomer === customer.key}
                    className="rounded-lg"
                  >
                    {savingCustomer === customer.key
                      ? <Loader2 className="h-4 w-4 animate-spin" />
                      : customer.channels && JSON.stringify(customer.channels) === JSON.stringify(draftChannels[customer.key])
                        ? <><Check className="mr-1 h-4 w-4" /> Saved</>
                        : <><Save className="mr-1 h-4 w-4" /> Save</>}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
        <p className="border-t border-slate-100 pt-4 text-xs text-slate-500">
          Customer directory is built from the latest 1,000 orders. Phone numbers are normalized to Kenya’s +254 format when sent.
        </p>
      </Card>
    </div>
  );
}
