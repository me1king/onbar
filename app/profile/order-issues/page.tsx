'use client';

import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock3, Loader2, MessageSquare } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { supabase } from '@/lib/supabaseClient';

type IssueEvent = {
  id: number;
  event_type: string;
  from_status: string | null;
  to_status: string;
  message: string | null;
  created_at: string;
};
type Issue = {
  id: string;
  order_id: number;
  category: string;
  description: string;
  created_at: string;
  progress: {
    status: 'open' | 'waiting_customer' | 'resolved' | 'closed';
    assigned_to: 'merchant' | 'customer' | 'none';
    resolution_note: string | null;
    updated_at: string;
  } | null;
  events: IssueEvent[];
};

function nextAction(issue: Issue): string {
  if (!issue.progress) return 'Status unavailable until issue tracking is installed.';
  if (issue.progress.status === 'resolved' || issue.progress.status === 'closed') return 'No action needed';
  if (issue.progress.assigned_to === 'customer') return 'Your response is needed';
  return 'Merchant response is needed';
}

export default function CustomerOrderIssuesPage() {
  const [issues, setIssues] = useState<Issue[]>([]);
  const [token, setToken] = useState('');
  const [messages, setMessages] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadIssues = useCallback(async (accessToken: string) => {
    const response = await fetch('/api/customer/order-issues', {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store'
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      setError(result.error || 'Order issues could not be loaded.');
      return;
    }
    setIssues(result.issues || []);
    setError('');
  }, []);

  useEffect(() => {
    const load = async () => {
      if (!supabase) {
        setError('Customer sign-in is unavailable.');
        setLoading(false);
        return;
      }
      const { data: { session }, error: sessionError } = await supabase.auth.getSession();
      if (sessionError || !session) {
        setError('Sign in to see updates about your reported order issues.');
        setLoading(false);
        return;
      }
      setToken(session.access_token);
      await loadIssues(session.access_token);
      setLoading(false);
    };
    void load();
  }, [loadIssues]);

  const respond = async (issue: Issue, action: 'confirm_resolved' | 'need_more_help') => {
    if (!token) return;
    const message = messages[issue.id] || '';
    setSavingId(issue.id);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/customer/order-issues', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ complaintId: issue.id, action, message })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(result.error || 'Your response could not be saved.');
        return;
      }
      setNotice(action === 'confirm_resolved' ? 'Thanks for confirming. This issue is now closed.' : 'Your follow-up was sent to the merchant.');
      setMessages(current => ({ ...current, [issue.id]: '' }));
      await loadIssues(token);
    } catch {
      setError('Your response could not be saved. Check your connection and try again.');
    } finally {
      setSavingId('');
    }
  };

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8 text-slate-900 sm:px-6">
      <div className="mx-auto max-w-4xl space-y-6">
        <header className="rounded-3xl bg-slate-900 p-6 text-white sm:p-8">
          <div className="flex items-start gap-4">
            <div className="rounded-2xl bg-white/10 p-3"><MessageSquare size={24} /></div>
            <div>
              <p className="text-xs font-black uppercase tracking-[0.2em] text-amber-300">Customer care</p>
              <h1 className="mt-2 text-2xl font-black sm:text-3xl">Order issue tracking</h1>
              <p className="mt-2 text-sm leading-6 text-slate-300">See the latest response and who needs to act next on a missing item, delivery issue, or complaint.</p>
            </div>
          </div>
        </header>

        {loading && <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="animate-spin" size={18} /> Loading order issues…</div>}
        {!loading && !issues.length && !error && <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">You have not reported any order issues.</div>}
        {!loading && issues.map(issue => (
          <article key={issue.id} className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs font-black uppercase tracking-wide text-slate-500">Order #{issue.order_id} · {issue.category.replaceAll('_', ' ')}</p>
                <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-700">{issue.description}</p>
                <p className="mt-2 text-xs text-slate-400">Reported {new Date(issue.created_at).toLocaleString()}</p>
              </div>
              <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-black uppercase">{issue.progress?.status.replaceAll('_', ' ') || 'tracking unavailable'}</span>
            </div>

            {issue.progress && (
              <div className="mt-5 rounded-2xl bg-slate-50 p-4">
                <p className="flex items-center gap-2 text-sm font-black text-slate-800">
                  {issue.progress.status === 'resolved' || issue.progress.status === 'closed'
                    ? <CheckCircle2 size={17} className="text-emerald-600" />
                    : <Clock3 size={17} className="text-amber-600" />}
                  {nextAction(issue)}
                </p>
                {issue.progress.resolution_note && <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-slate-700">{issue.progress.resolution_note}</p>}
              </div>
            )}

            {!!issue.events.length && (
              <ol className="mt-5 space-y-3 border-l-2 border-slate-100 pl-4">
                {issue.events.map(event => (
                  <li key={event.id} className="text-xs leading-5 text-slate-500">
                    <span className="font-bold text-slate-700">{event.event_type.replaceAll('_', ' ')}</span>
                    <span> · {new Date(event.created_at).toLocaleString()}</span>
                    {event.message && <p className="mt-1 whitespace-pre-wrap text-sm text-slate-600">{event.message}</p>}
                  </li>
                ))}
              </ol>
            )}

            {issue.progress?.status === 'waiting_customer' && (
              <div className="mt-5 space-y-3">
                <Button type="button" disabled={savingId === issue.id} onClick={event => {
                  event.preventDefault();
                  void respond(issue, 'confirm_resolved');
                }} className="bg-emerald-700 hover:bg-emerald-800">
                  {savingId === issue.id && <Loader2 className="mr-2 animate-spin" size={15} />}Confirm resolved
                </Button>
                <form onSubmit={event => { event.preventDefault(); void respond(issue, 'need_more_help'); }} className="space-y-3">
                  <Textarea
                    value={messages[issue.id] || ''}
                    onChange={event => setMessages(current => ({ ...current, [issue.id]: event.target.value }))}
                    minLength={10}
                    maxLength={2000}
                    placeholder="If it still needs attention, explain what remains unresolved (10-2,000 characters)."
                  />
                  <Button type="submit" variant="outline" disabled={savingId === issue.id || (messages[issue.id] || '').trim().length < 10}>
                    {savingId === issue.id && <Loader2 className="mr-2 animate-spin" size={15} />}Need more help
                  </Button>
                </form>
              </div>
            )}
          </article>
        ))}
        {notice && <p role="status" className="flex items-start gap-2 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900"><CheckCircle2 size={17} className="mt-0.5 shrink-0" />{notice}</p>}
        {error && <p role="alert" className="flex items-start gap-2 rounded-xl bg-rose-50 p-3 text-sm text-rose-800"><AlertTriangle size={17} className="mt-0.5 shrink-0" />{error}</p>}
      </div>
    </main>
  );
}
