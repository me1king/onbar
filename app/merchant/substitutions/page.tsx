'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle, CheckCircle2, Clock3, Loader2, PackageCheck, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { supabase } from '@/lib/supabaseClient';

type Replacement = { productId: number; name: string; available: number };
type Rule = {
  id: string;
  original_product_id: number;
  replacement_product_id: number;
  created_by: string;
  created_at: string;
  updated_at: string;
};
type EligibleItem = {
  orderId: number;
  orderItemId: number;
  productId: number;
  productName: string;
  quantity: number;
  unitPrice: number;
  size: string | null;
  recommendedReplacementProductId: number | null;
  replacementProducts: Replacement[];
};
type Proposal = {
  id: string;
  order_id: number;
  order_item_id: number;
  original_product_name: string;
  replacement_product_name: string;
  quantity: number;
  unit_price: number;
  status: string;
  created_at: string;
  expires_at: string;
};
type CustomerIssue = {
  id: string;
  order_id: number;
  category: string;
  description: string;
  created_at: string;
  progress: {
    status: string;
    assigned_to: string;
    resolution_note: string | null;
    updated_at: string;
  } | null;
};

export default function MerchantSubstitutionsPage() {
  const [applicationId, setApplicationId] = useState('');
  const [token, setToken] = useState('');
  const [role, setRole] = useState('');
  const [items, setItems] = useState<EligibleItem[]>([]);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [rules, setRules] = useState<Rule[]>([]);
  const [ruleProducts, setRuleProducts] = useState<Replacement[]>([]);
  const [issues, setIssues] = useState<CustomerIssue[]>([]);
  const [issueReplies, setIssueReplies] = useState<Record<string, string>>({});
  const [selectedItem, setSelectedItem] = useState('');
  const [replacementProductId, setReplacementProductId] = useState('');
  const [ruleOriginalProductId, setRuleOriginalProductId] = useState('');
  const [ruleReplacementProductId, setRuleReplacementProductId] = useState('');
  const [pin, setPin] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const currentItem = useMemo(
    () => items.find(item => String(item.orderItemId) === selectedItem) || null,
    [items, selectedItem]
  );
  const canManage = role === 'owner' || role === 'manager';

  const loadWorkspace = useCallback(async (accessToken = token) => {
    if (!applicationId || !accessToken) return;
    setError('');
    const response = await fetch(`/api/merchant/substitutions?applicationId=${encodeURIComponent(applicationId)}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store'
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      setError(result.error || 'Substitution workspace could not be loaded.');
      return;
    }
    setRole(result.role || '');
    setItems(result.items || []);
    setProposals(result.proposals || []);
    setRules(result.rules || []);
    setRuleProducts(result.ruleProducts || []);
    setIssues(result.issues || []);
  }, [applicationId, token]);

  const saveRule = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!ruleOriginalProductId || !ruleReplacementProductId || !token) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/merchant/substitutions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          action: 'save_rule',
          applicationId,
          originalProductId: Number(ruleOriginalProductId),
          replacementProductId: Number(ruleReplacementProductId),
          pin
        })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(result.error || 'The substitution rule could not be saved.');
        return;
      }
      setRuleOriginalProductId('');
      setRuleReplacementProductId('');
      setPin('');
      setNotice('Rule saved. It will preselect this replacement only when it is in stock and the order price matches; customer approval is still required.');
      await loadWorkspace();
    } catch {
      setError('The substitution rule could not be saved. Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  };

  const deleteRule = async (ruleId: string) => {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/merchant/substitutions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action: 'delete_rule', applicationId, ruleId, pin })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(result.error || 'The substitution rule could not be removed.');
        return;
      }
      setPin('');
      setNotice('Substitution rule removed.');
      await loadWorkspace();
    } catch {
      setError('The substitution rule could not be removed. Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('applicationId') || '';
    setApplicationId(id);
    if (!id) {
      setError('Open this page from a merchant business workspace.');
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!applicationId) return;
    const start = async () => {
      if (!supabase) {
        setError('Merchant sign-in is unavailable.');
        setLoading(false);
        return;
      }
      const { data: { session }, error: sessionError } = await supabase.auth.getSession();
      if (sessionError || !session) {
        setError('Sign in to your merchant account to manage substitutions.');
        setLoading(false);
        return;
      }
      setToken(session.access_token);
      await loadWorkspace(session.access_token);
      setLoading(false);
    };
    void start();
  }, [applicationId, loadWorkspace]);

  const submitProposal = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!currentItem || !replacementProductId || !token) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/merchant/substitutions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          action: 'propose',
          applicationId,
          orderItemId: currentItem.orderItemId,
          replacementProductId: Number(replacementProductId),
          pin
        })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(result.error || 'The customer proposal could not be created.');
        return;
      }
      setNotice('The customer was notified. The order item and its price have not changed.');
      setSelectedItem('');
      setReplacementProductId('');
      setPin('');
      await loadWorkspace();
    } catch {
      setError('The customer proposal could not be created. Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  };

  const applyProposal = async (proposalId: string) => {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/merchant/substitutions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action: 'apply', applicationId, proposalId, pin })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(result.error || 'The approved substitution could not be applied.');
        return;
      }
      setNotice('The customer-approved replacement was applied at the original item price.');
      setPin('');
      await loadWorkspace();
    } catch {
      setError('The approved substitution could not be applied. Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  };

  const replyToIssue = async (event: FormEvent<HTMLFormElement>, issue: CustomerIssue) => {
    event.preventDefault();
    const message = issueReplies[issue.id]?.trim() || '';
    if (message.length < 10 || message.length > 2000) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/merchant/substitutions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action: 'reply_issue', applicationId, complaintId: issue.id, message, pin })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(result.error || 'Your response could not be saved.');
        return;
      }
      setIssueReplies(current => ({ ...current, [issue.id]: '' }));
      setPin('');
      setNotice('Your response was sent to the customer. The issue is now waiting for their reply.');
      await loadWorkspace();
    } catch {
      setError('Your response could not be saved. Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8 text-slate-900 sm:px-6">
      <div className="mx-auto max-w-5xl space-y-6">
        <header className="rounded-3xl bg-slate-900 p-6 text-white sm:p-8">
          <div className="flex items-start gap-4">
            <div className="rounded-2xl bg-white/10 p-3"><PackageCheck size={24} /></div>
            <div>
              <p className="text-xs font-black uppercase tracking-[0.2em] text-amber-300">Merchant order care</p>
              <h1 className="mt-2 text-2xl font-black sm:text-3xl">Customer-approved substitutions</h1>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-300">
                Ask before replacing an item. Proposals require an account-linked order, available stock, and the same item price. An accepted proposal does not change the order until you apply it.
              </p>
            </div>
          </div>
        </header>

        {loading && <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="animate-spin" size={18} /> Loading substitutions…</div>}
        {!loading && (
          <>
            <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
              <div className="mb-5 flex items-center justify-between gap-3">
                <div><h2 className="text-lg font-black">Suggest a replacement</h2><p className="mt-1 text-sm text-slate-500">The customer gets one hour to accept or decline.</p></div>
                <Button type="button" variant="outline" onClick={() => void loadWorkspace()} disabled={saving}><RefreshCw size={15} className="mr-2" />Refresh</Button>
              </div>
              {!canManage && <p className="rounded-2xl bg-amber-50 p-4 text-sm text-amber-900">Only the business owner or a manager can create or apply substitutions.</p>}
              {canManage && !items.length && <p className="rounded-2xl bg-slate-50 p-4 text-sm text-slate-600">No eligible account-linked order items currently have a same-price replacement in stock.</p>}
              {canManage && !!items.length && (
                <form onSubmit={submitProposal} className="grid gap-4 sm:grid-cols-2">
                  <label className="grid gap-2 text-sm font-bold">Order item
                    <select required value={selectedItem} onChange={event => {
                      const nextItem = items.find(item => String(item.orderItemId) === event.target.value);
                      setSelectedItem(event.target.value);
                      setReplacementProductId(nextItem?.replacementProducts.some(product => product.productId === nextItem.recommendedReplacementProductId)
                        ? String(nextItem.recommendedReplacementProductId)
                        : '');
                    }} className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm font-normal">
                      <option value="">Choose an order item</option>
                      {items.map(item => <option key={item.orderItemId} value={item.orderItemId}>Order #{item.orderId} · {item.productName} × {item.quantity}</option>)}
                    </select>
                  </label>
                  <label className="grid gap-2 text-sm font-bold">Same-price replacement
                    <select required value={replacementProductId} onChange={event => setReplacementProductId(event.target.value)} disabled={!currentItem} className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm font-normal disabled:bg-slate-50">
                      <option value="">Choose a replacement</option>
                      {currentItem?.replacementProducts.map(product => <option key={product.productId} value={product.productId}>{product.name} · {product.available} available</option>)}
                    </select>
                  </label>
                  {role === 'manager' && <label className="grid gap-2 text-sm font-bold sm:col-span-2">Manager PIN
                    <Input value={pin} onChange={event => setPin(event.target.value)} inputMode="numeric" autoComplete="off" required />
                  </label>}
                  <p className="text-xs leading-5 text-slate-500 sm:col-span-2">The customer order and inventory stay unchanged while awaiting a decision. Customer-accepted replacements are allocated only after you apply them while the merchant is approved, online, open, and has enough stock.</p>
                  <Button type="submit" disabled={saving || !currentItem || !replacementProductId} className="sm:col-span-2">
                    {saving ? <Loader2 className="mr-2 animate-spin" size={16} /> : <PackageCheck className="mr-2" size={16} />}
                    Send customer approval request
                  </Button>
                </form>
              )}
            </section>

            <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
              <div className="mb-5">
                <h2 className="text-lg font-black">Automatic substitution suggestions</h2>
                <p className="mt-1 text-sm leading-6 text-slate-500">Set a preferred replacement for an item that runs out. Rules only preselect a currently available, same-price option; the customer must still accept and you must apply the change.</p>
              </div>
              {canManage && ruleProducts.length > 1 && (
                <form onSubmit={saveRule} className="grid gap-4 sm:grid-cols-2">
                  <label className="grid gap-2 text-sm font-bold">When this product is unavailable
                    <select required value={ruleOriginalProductId} onChange={event => setRuleOriginalProductId(event.target.value)} className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm font-normal">
                      <option value="">Choose original product</option>
                      {ruleProducts.map(product => <option key={product.productId} value={product.productId}>{product.name}</option>)}
                    </select>
                  </label>
                  <label className="grid gap-2 text-sm font-bold">Prefer this replacement
                    <select required value={ruleReplacementProductId} onChange={event => setRuleReplacementProductId(event.target.value)} className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm font-normal">
                      <option value="">Choose preferred replacement</option>
                      {ruleProducts.filter(product => String(product.productId) !== ruleOriginalProductId)
                        .map(product => <option key={product.productId} value={product.productId}>{product.name}</option>)}
                    </select>
                  </label>
                  {role === 'manager' && <label className="grid gap-2 text-sm font-bold sm:col-span-2">Manager PIN
                    <Input value={pin} onChange={event => setPin(event.target.value)} inputMode="numeric" autoComplete="off" required />
                  </label>}
                  <Button type="submit" disabled={saving || !ruleOriginalProductId || !ruleReplacementProductId || ruleOriginalProductId === ruleReplacementProductId} className="sm:col-span-2">
                    {saving && <Loader2 className="mr-2 animate-spin" size={15} />}Save preferred replacement
                  </Button>
                </form>
              )}
              {canManage && ruleProducts.length < 2 && <p className="rounded-2xl bg-slate-50 p-4 text-sm text-slate-600">Add at least two products to this merchant&apos;s current offer before setting a substitution rule.</p>}
              {!!rules.length && <div className="mt-5 space-y-2">
                {rules.map(rule => {
                  const original = ruleProducts.find(product => product.productId === Number(rule.original_product_id));
                  const replacement = ruleProducts.find(product => product.productId === Number(rule.replacement_product_id));
                  return (
                    <div key={rule.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-100 p-3 text-sm">
                      <p><strong>{original?.name || `Product ${rule.original_product_id}`}</strong> → {replacement?.name || `Product ${rule.replacement_product_id}`}</p>
                      {canManage && <Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => void deleteRule(rule.id)}>Remove</Button>}
                    </div>
                  );
                })}
              </div>}
              {!rules.length && <p className="mt-4 text-sm text-slate-500">No automatic substitution suggestions have been configured.</p>}
            </section>

            <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
              <h2 className="mb-4 text-lg font-black">Request status</h2>
              {!proposals.length && <p className="rounded-2xl bg-slate-50 p-4 text-sm text-slate-600">No substitution requests yet.</p>}
              <div className="space-y-3">
                {proposals.map(proposal => (
                  <article key={proposal.id} className="rounded-2xl border border-slate-100 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-xs font-black uppercase tracking-wide text-slate-500">Order #{proposal.order_id} · quantity {proposal.quantity}</p>
                        <p className="mt-2 font-bold">{proposal.original_product_name} → {proposal.replacement_product_name}</p>
                        <p className="mt-1 text-xs text-slate-500">Same unit price: KSh {Number(proposal.unit_price).toLocaleString()}</p>
                      </div>
                      <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-black uppercase">{proposal.status.replaceAll('_', ' ')}</span>
                    </div>
                    {proposal.status === 'pending' && <p className="mt-3 flex items-center gap-2 text-xs text-amber-800"><Clock3 size={15} /> Awaiting the customer. The original order item remains in place.</p>}
                    {proposal.status === 'accepted' && (
                      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-emerald-50 p-3">
                        <p className="flex items-start gap-2 text-xs leading-5 text-emerald-900"><CheckCircle2 size={16} className="mt-0.5 shrink-0" />Customer approved. Apply only when you can fulfill the replacement.</p>
                        {canManage
                          ? <Button type="button" size="sm" disabled={saving} onClick={() => void applyProposal(proposal.id)}>
                            {saving && <Loader2 className="mr-2 animate-spin" size={14} />}Apply approved replacement
                          </Button>
                          : <p className="text-xs font-bold text-emerald-900">Owner or manager action required.</p>}
                      </div>
                    )}
                  </article>
                ))}
              </div>
            </section>

            <section id="issues" className="scroll-mt-6 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
              <h2 className="mb-1 text-lg font-black">Customer order issues</h2>
              <p className="mb-4 text-sm text-slate-500">Reply to missing-item, wrong-item, delivery, and other complaints linked to your orders.</p>
              {!issues.length && <p className="rounded-2xl bg-slate-50 p-4 text-sm text-slate-600">No customer-reported issues are linked to your orders.</p>}
              <div className="space-y-4">
                {issues.map(issue => (
                  <article key={issue.id} className="rounded-2xl border border-slate-100 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-xs font-black uppercase tracking-wide text-slate-500">Order #{issue.order_id} · {issue.category.replaceAll('_', ' ')}</p>
                        <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-700">{issue.description}</p>
                        <p className="mt-1 text-xs text-slate-400">Reported {new Date(issue.created_at).toLocaleString()}</p>
                      </div>
                      <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-black uppercase">{issue.progress?.status.replaceAll('_', ' ') || 'tracking unavailable'}</span>
                    </div>
                    {issue.progress?.resolution_note && <p className="mt-3 whitespace-pre-wrap rounded-xl bg-slate-50 p-3 text-sm text-slate-700"><strong>Latest update:</strong> {issue.progress.resolution_note}</p>}
                    {issue.progress?.status === 'open' && canManage && (
                      <form onSubmit={event => void replyToIssue(event, issue)} className="mt-4 space-y-3">
                        {role === 'manager' && <Input value={pin} onChange={event => setPin(event.target.value)} inputMode="numeric" autoComplete="off" placeholder="Manager PIN" required />}
                        <textarea
                          value={issueReplies[issue.id] || ''}
                          onChange={event => setIssueReplies(current => ({ ...current, [issue.id]: event.target.value }))}
                          minLength={10}
                          maxLength={2000}
                          required
                          rows={3}
                          placeholder="Explain what you did or what happens next (10-2,000 characters)."
                          className="w-full rounded-xl border border-slate-200 p-3 text-sm"
                        />
                        <Button type="submit" disabled={saving || (issueReplies[issue.id] || '').trim().length < 10}>
                          {saving && <Loader2 className="mr-2 animate-spin" size={15} />}Send customer update
                        </Button>
                      </form>
                    )}
                    {issue.progress?.status === 'open' && !canManage && <p className="mt-3 text-xs font-bold text-amber-800">Owner or manager response is needed.</p>}
                    {issue.progress?.status === 'waiting_customer' && <p className="mt-3 flex items-center gap-2 text-xs font-bold text-amber-800"><Clock3 size={15} />Waiting for the customer to confirm or request more help.</p>}
                    {(issue.progress?.status === 'resolved' || issue.progress?.status === 'closed') && <p className="mt-3 flex items-center gap-2 text-xs font-bold text-emerald-800"><CheckCircle2 size={15} />No further action required.</p>}
                  </article>
                ))}
              </div>
            </section>
          </>
        )}
        {notice && <p role="status" className="flex items-start gap-2 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900"><CheckCircle2 size={17} className="mt-0.5 shrink-0" />{notice}</p>}
        {error && <p role="alert" className="flex items-start gap-2 rounded-xl bg-rose-50 p-3 text-sm text-rose-800"><AlertTriangle size={17} className="mt-0.5 shrink-0" />{error}</p>}
      </div>
    </main>
  );
}
