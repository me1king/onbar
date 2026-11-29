'use client';

import * as React from 'react';
import { AlertCircle, CheckCircle2, Loader2, Mail } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';

export default function WaitlistChannelsUpdate() {
  const [sending, setSending] = React.useState(false);
  const [result, setResult] = React.useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const sendUpdate = async () => {
    if (sending) return;
    const confirmed = window.confirm(
      'Send the one-time service update to every active waitlist email address, including people who did not opt into promotional email? Explicit unsubscribes, bounces and complaints will be excluded. This does not opt anyone into marketing.'
    );
    if (!confirmed) return;

    setSending(true);
    setResult(null);
    try {
      const response = await fetch('/api/admin/broadcast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel: 'email',
          emailAudience: 'waitlist_all',
          campaignTemplate: 'waitlist_channels_update',
          schedule: 'now'
        })
      });
      const data = await response.json() as {
        count?: number;
        suppressed?: number;
        error?: string;
      };
      if (!response.ok) throw new Error(data.error || 'The waitlist update could not be sent.');
      setResult({
        type: 'success',
        message: `Sent to ${data.count || 0} active waitlist addresses. ${data.suppressed || 0} bounced or complained addresses were excluded.`
      });
    } catch (error) {
      setResult({
        type: 'error',
        message: error instanceof Error ? error.message : 'The waitlist update could not be sent.'
      });
    } finally {
      setSending(false);
    }
  };

  return (
    <Card className="flex flex-col gap-4 rounded-2xl border-sky-200 bg-sky-50 p-5 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-3">
        <Mail size={20} aria-hidden="true" className="mt-0.5 shrink-0 text-sky-800" />
        <div>
          <h2 className="font-bold text-sky-950">One-time waitlist update</h2>
          <p className="mt-1 max-w-3xl text-sm leading-6 text-sky-900">
            Let the whole active waitlist know email is available while WhatsApp and SMS are being developed.
            This service note includes people who did not opt into promotional email, but excludes anyone who
            unsubscribed or whose address bounced or complained. It does not subscribe anyone to marketing.
          </p>
          {result && (
            <p role={result.type === 'error' ? 'alert' : 'status'} className={`mt-3 flex items-start gap-2 text-sm font-semibold ${result.type === 'success' ? 'text-emerald-800' : 'text-rose-800'}`}>
              {result.type === 'success'
                ? <CheckCircle2 size={17} aria-hidden="true" className="mt-0.5 shrink-0" />
                : <AlertCircle size={17} aria-hidden="true" className="mt-0.5 shrink-0" />}
              {result.message}
            </p>
          )}
        </div>
      </div>
      <Button type="button" onClick={sendUpdate} disabled={sending} className="min-h-11 shrink-0 rounded-xl bg-sky-800 px-5 text-white hover:bg-sky-900">
        {sending
          ? <><Loader2 size={16} aria-hidden="true" className="mr-2 animate-spin" /> Sending…</>
          : <><Mail size={16} aria-hidden="true" className="mr-2" /> Send one-time update</>}
      </Button>
    </Card>
  );
}
