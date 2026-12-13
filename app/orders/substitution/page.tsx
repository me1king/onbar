'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, ArrowLeft, CheckCircle2, Clock3, Loader2, PackageCheck, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { supabase } from '@/lib/supabaseClient';

type Proposal = {
  id: string;
  order_id: number;
  original_product_name: string;
  replacement_product_name: string;
  quantity: number;
  unit_price: number;
  status: 'pending' | 'accepted' | 'rejected' | 'applied' | 'expired';
  expires_at: string;
};

export default function CustomerSubstitutionPage() {
  const [proposalId, setProposalId] = useState('');
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [token, setToken] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('proposalId') || '';
    setProposalId(id);
    const load = async () => {
      if (!supabase || !id) {
        setMessage(!id ? 'This substitution link is incomplete.' : 'Customer sign-in is unavailable.');
        setLoading(false);
        return;
      }
      const { data: { session }, error } = await supabase.auth.getSession();
      if (error || !session) {
        setMessage('Sign in to the customer account that placed this order, then reopen the notification.');
        setLoading(false);
        return;
      }
      setToken(session.access_token);
      const response = await fetch(`/api/customer/substitutions?proposalId=${encodeURIComponent(id)}`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
        cache: 'no-store'
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) setMessage(result.error || 'Substitution details could not be loaded.');
      else setProposal(result.proposal as Proposal);
      setLoading(false);
    };
    void load();
  }, []);

  const respond = async (decision: 'accepted' | 'rejected') => {
    if (!token || !proposalId) return;
    setSaving(true);
    setMessage('');
    try {
      const response = await fetch('/api/customer/substitutions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ proposalId, decision })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        setMessage(result.error || 'Your decision could not be saved.');
        return;
      }
      setProposal(current => current ? { ...current, status: result.status } : current);
    } catch {
      setMessage('Your decision could not be saved. Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 text-slate-900">
      <div className="mx-auto max-w-xl">
        <Link href="/profile" className="mb-6 inline-flex items-center gap-2 text-sm font-bold text-slate-600 hover:text-slate-900">
          <ArrowLeft size={16} /> Back to your account
        </Link>
        <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-amber-700">
            <PackageCheck size={24} />
          </div>
          <h1 className="text-2xl font-black tracking-tight">Review a replacement</h1>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            The merchant has suggested a replacement for an item in your order. The item will not change unless you approve it.
          </p>

          {loading && <div className="mt-8 flex items-center gap-2 text-sm text-slate-500"><Loader2 className="animate-spin" size={18} /> Loading request…</div>}
          {!loading && proposal && (
            <div className="mt-7 space-y-5">
              <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4">
                <p className="text-xs font-black uppercase tracking-wide text-slate-500">Order #{proposal.order_id}</p>
                <p className="mt-3 text-sm text-slate-500">Unavailable item</p>
                <p className="font-bold">{proposal.original_product_name} × {proposal.quantity}</p>
                <p className="mt-3 text-sm text-slate-500">Suggested replacement</p>
                <p className="font-bold">{proposal.replacement_product_name} × {proposal.quantity}</p>
                <p className="mt-3 text-sm font-semibold">Same unit price: KSh {Number(proposal.unit_price).toLocaleString()}</p>
              </div>

              {proposal.status === 'pending' && new Date(proposal.expires_at).getTime() > Date.now() ? (
                <>
                  <p className="flex items-start gap-2 text-xs leading-5 text-slate-500">
                    <Clock3 size={15} className="mt-0.5 shrink-0" />
                    Please respond within one hour. If approved, the merchant must still apply the replacement before fulfilling your order.
                  </p>
                  <div className="flex flex-col gap-3 sm:flex-row">
                    <Button disabled={saving} onClick={() => void respond('accepted')} className="flex-1 bg-emerald-700 hover:bg-emerald-800">
                      {saving ? <Loader2 className="mr-2 animate-spin" size={16} /> : <CheckCircle2 className="mr-2" size={16} />}
                      Approve replacement
                    </Button>
                    <Button disabled={saving} onClick={() => void respond('rejected')} variant="outline" className="flex-1">
                      <XCircle className="mr-2" size={16} /> Decline
                    </Button>
                  </div>
                </>
              ) : (
                <div className="rounded-2xl bg-slate-50 p-4 text-sm leading-6 text-slate-700">
                  {proposal.status === 'accepted' && 'You approved this replacement. The order item stays unchanged until the merchant applies it.'}
                  {proposal.status === 'applied' && 'The merchant applied the replacement you approved. The item price was not changed.'}
                  {proposal.status === 'rejected' && 'You declined this replacement. The merchant has been notified and must resolve the item another way.'}
                  {proposal.status === 'expired' && 'This request expired. The merchant has not changed the order item.'}
                  {proposal.status === 'pending' && 'This request has expired. The merchant has not changed the order item.'}
                </div>
              )}
            </div>
          )}
          {message && <p role="alert" className="mt-6 flex items-start gap-2 rounded-xl bg-rose-50 p-3 text-sm text-rose-800"><AlertTriangle size={17} className="mt-0.5 shrink-0" />{message}</p>}
        </section>
      </div>
    </main>
  );
}
