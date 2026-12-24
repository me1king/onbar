'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ArrowLeft, ChevronLeft, ChevronRight, RefreshCw, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatPrice } from '@/lib/utils';
import { DRINK_QUIZ_QUESTIONS, type DrinkQuizRuleAnswerKey } from '@/lib/drinkQuiz';

type QuizProfile = {
  email: string;
  first_name: string;
  answers: Record<string, string>;
  recommendations: Array<{
    product_id: number;
    name: string;
    price: number;
    kind: 'drink' | 'snack';
    reason: string;
  }>;
  purchaseCount: number;
  lifetimeSpend: number;
  purchasedProducts: Array<{
    product_id: number;
    name: string;
    units: number;
    spend: number;
    purchaseCount: number;
    lastPurchasedAt: string;
  }>;
  attribution_source: string;
  attribution_campaign: string;
  attribution_content: string;
  age_confirmed_at: string;
  marketing_consent_at: string;
  created_at: string;
  updated_at: string;
  marketingEligible: boolean;
  marketingStatus: string;
  dailySendStatus: string | null;
};

type Product = {
  id: number;
  name: string;
  price: number;
  category?: string | null;
  sub_category?: string | null;
  brand?: string | null;
  stock?: number | null;
  variant_stock?: Record<string, number> | null;
};

type Rule = {
  product_id: number;
  answer_key: DrinkQuizRuleAnswerKey;
  answer_value: string;
  priority: number;
  ad_label?: string | null;
};

type PurchaseProduct = { id: number; name: string };

type ProfileResponse = {
  profiles?: QuizProfile[];
  total?: number;
  offset?: number;
  pageSize?: number;
  products?: Product[];
  purchasedProductOptions?: PurchaseProduct[];
  rules?: Rule[];
  rulesAvailable?: boolean;
  canSend?: boolean;
  emailConfigured?: boolean;
  warnings?: string[];
  error?: string;
};

type AudienceGroup = 'all' | 'light' | 'surprise' | 'budget-low' | 'budget-mid' | 'budget-high' | 'buyers';

function productIdFromRecommendation(value: unknown) {
  if (!value || typeof value !== 'object' || !('product_id' in value)) return 0;
  return Number((value as { product_id?: unknown }).product_id) || 0;
}

export default function DrinkQuizProfiles() {
  const dashboardPath = usePathname().startsWith('/admin/') ? '/admin' : '/lord';
  const [profiles, setProfiles] = React.useState<QuizProfile[]>([]);
  const [products, setProducts] = React.useState<Product[]>([]);
  const [purchaseProducts, setPurchaseProducts] = React.useState<PurchaseProduct[]>([]);
  const [rules, setRules] = React.useState<Rule[]>([]);
  const [total, setTotal] = React.useState(0);
  const [offset, setOffset] = React.useState(0);
  const [pageSize, setPageSize] = React.useState(100);
  const [selectedProductId, setSelectedProductId] = React.useState('');
  const [purchasedProductId, setPurchasedProductId] = React.useState('');
  const [activeGroup, setActiveGroup] = React.useState<AudienceGroup>('all');
  const [filters, setFilters] = React.useState<Record<string, string>>({});
  const [search, setSearch] = React.useState('');
  const [loading, setLoading] = React.useState(true);
  const [canSend, setCanSend] = React.useState(false);
  const [emailConfigured, setEmailConfigured] = React.useState(false);
  const [warnings, setWarnings] = React.useState<string[]>([]);
  const [error, setError] = React.useState('');
  const [notice, setNotice] = React.useState('');
  const [sendingEmail, setSendingEmail] = React.useState('');
  const [sendProgress, setSendProgress] = React.useState<{ sent: number; total: number } | null>(null);

  const selectedProduct = products.find(product => String(product.id) === selectedProductId);

  const loadProfiles = React.useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch(`/api/admin/drink-quiz/profiles?offset=${offset}`, { cache: 'no-store' });
      const result = await response.json() as ProfileResponse;
      if (!response.ok) throw new Error(result.error || 'Quiz customer profiles could not be loaded.');
      setProfiles(result.profiles || []);
      setProducts(result.products || []);
      setPurchaseProducts(result.purchasedProductOptions || []);
      setRules(result.rules || []);
      setTotal(result.total || 0);
      setPageSize(result.pageSize || 100);
      setCanSend(result.canSend === true);
      setEmailConfigured(result.emailConfigured === true);
      setWarnings(result.warnings || []);
      setSelectedProductId(current => current || String(result.products?.[0]?.id || ''));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Quiz customer profiles could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, [offset]);

  React.useEffect(() => {
    void loadProfiles();
  }, [loadProfiles]);

  const filteredProfiles = profiles.filter(profile => {
    const term = search.trim().toLowerCase();
    if (term && !`${profile.first_name} ${profile.email} ${profile.attribution_campaign}`.toLowerCase().includes(term)) return false;
    if (Object.entries(filters).some(([key, value]) => value && profile.answers[key] !== value)) return false;
    if (activeGroup === 'light' && !['No alcohol', 'Light (up to 5% ABV)'].includes(profile.answers.strength)) return false;
    if (activeGroup === 'surprise'
      && profile.answers.drinkType !== 'Surprise me'
      && profile.answers.adventure !== 'Surprise me') return false;
    if (activeGroup === 'budget-low' && profile.answers.budget !== 'Under KSh 3,000') return false;
    if (activeGroup === 'budget-mid' && profile.answers.budget !== 'KSh 3,000–6,000') return false;
    if (activeGroup === 'budget-high' && profile.answers.budget !== 'Over KSh 6,000') return false;
    if (activeGroup === 'buyers' && !profile.purchasedProducts.some(item =>
      !purchasedProductId || String(item.product_id) === purchasedProductId
    )) return false;
    if (purchasedProductId && !profile.purchasedProducts.some(item => String(item.product_id) === purchasedProductId)) return false;
    if (selectedProductId) {
      const productId = Number(selectedProductId);
      const previouslyRecommended = profile.recommendations.some(item => productIdFromRecommendation(item) === productId);
      const hasCuratedMatch = rules.some(rule =>
        rule.product_id === productId && profile.answers[rule.answer_key] === rule.answer_value
      );
      if (!previouslyRecommended && !hasCuratedMatch) return false;
    }
    return true;
  });

  async function sendDailyPickToGroup() {
    const recipients = filteredProfiles.filter(profile => profile.marketingEligible && !profile.dailySendStatus);
    if (!selectedProductId || !canSend || !recipients.length) return;
    if (!window.confirm(`Send today’s ${selectedProduct?.name || 'product'} offer to ${recipients.length} opted-in customers in this group?`)) return;
    setSendingEmail('group');
    setSendProgress({ sent: 0, total: recipients.length });
    setError('');
    setNotice('');
    let sent = 0;
    let skipped = 0;
    const skipReasons = new Set<string>();
    try {
      for (let index = 0; index < recipients.length; index += 1) {
        const profile = recipients[index];
        const response = await fetch('/api/admin/drink-quiz/profiles', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: profile.email,
            productId: selectedProductId,
            message: ''
          })
        });
        const result = await response.json() as { sent?: boolean; error?: string };
        if (response.ok || result.sent) sent += 1;
        else {
          skipped += 1;
          if (result.error) skipReasons.add(result.error);
        }
        setSendProgress({ sent: index + 1, total: recipients.length });
      }
      const reasonSummary = [...skipReasons].slice(0, 3).join(' ');
      setNotice(`${sent} sent; ${skipped} skipped.${reasonSummary ? ` ${reasonSummary}` : ''}`);
      await loadProfiles();
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : 'The group campaign could not be completed.');
    } finally {
      setSendingEmail('');
      setSendProgress(null);
    }
  }

  const groupSpecs: Array<{ key: AudienceGroup; label: string; description: string; matches: (profile: QuizProfile) => boolean }> = [
    { key: 'all', label: 'All eligible', description: 'Active email opt-ins', matches: profile => profile.marketingEligible },
    { key: 'light', label: 'Light or no alcohol', description: 'Non-strong preferences', matches: profile => ['No alcohol', 'Light (up to 5% ABV)'].includes(profile.answers.strength) },
    { key: 'surprise', label: 'Surprise me', description: 'Open to discovery', matches: profile =>
      profile.answers.drinkType === 'Surprise me' || profile.answers.adventure === 'Surprise me'
    },
    { key: 'budget-low', label: 'Under KSh 3,000', description: 'Quiz budget range', matches: profile => profile.answers.budget === 'Under KSh 3,000' },
    { key: 'budget-mid', label: 'KSh 3,000–6,000', description: 'Quiz budget range', matches: profile => profile.answers.budget === 'KSh 3,000–6,000' },
    { key: 'budget-high', label: 'Over KSh 6,000', description: 'Quiz budget range', matches: profile => profile.answers.budget === 'Over KSh 6,000' },
    { key: 'buyers', label: 'Product buyers', description: 'Past paid orders', matches: profile => profile.purchasedProducts.some(item =>
      !purchasedProductId || String(item.product_id) === purchasedProductId
    ) }
  ];
  const groupCount = (key: AudienceGroup) => profiles.filter(profile =>
    profile.marketingEligible && Boolean(groupSpecs.find(group => group.key === key)?.matches(profile))
  ).length;
  const matchedCount = filteredProfiles.length;
  const eligibleCount = filteredProfiles.filter(profile => profile.marketingEligible && !profile.dailySendStatus).length;
  const activeGroupLabel = groupSpecs.find(group => group.key === activeGroup)?.label || 'All opted-in';
  const purchasedProductName = purchaseProducts.find(product => String(product.id) === purchasedProductId)?.name;
  const quickFilters = [
    { key: 'occasion', label: 'Occasion' },
    { key: 'drinkType', label: 'Drink style' },
    { key: 'taste', label: 'Taste' },
    { key: 'snack', label: 'Snack' },
    { key: 'budget', label: 'Budget' }
  ];

  return (
    <main className="mx-auto max-w-7xl space-y-6 bg-background p-4 text-foreground sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <Link className="mb-3 inline-flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground" href={`${dashboardPath}/drink-quiz`}>
            <ArrowLeft size={16} /> Quiz merchandising
          </Link>
          <h1 className="text-3xl font-bold">Find Your Pour customers</h1>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-muted-foreground">
            Group customers by quiz preferences and verified purchases, then prepare a product offer for opted-in customers.
          </p>
        </div>
        <Button className="gap-2" disabled={loading} onClick={() => void loadProfiles()} type="button" variant="outline">
          <RefreshCw size={16} /> Refresh groups
        </Button>
      </header>

      {error && <p className="rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive" role="alert">{error}</p>}
      {notice && <p className="rounded-xl border border-emerald-700/30 bg-emerald-700/10 p-4 text-sm text-emerald-800 dark:text-emerald-200" role="status">{notice}</p>}
      {warnings.map(warning => <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-900 dark:text-amber-100" key={warning}>{warning}</p>)}
      {!emailConfigured && (
        <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-900 dark:text-amber-100">
          Email delivery is not configured. Groups and profiles are available; sending is disabled.
        </p>
      )}

      <section aria-label="Customer audience groups" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {groupSpecs.map(group => (
          <button
            aria-pressed={activeGroup === group.key}
            className={`min-h-28 rounded-xl border p-4 text-left transition-colors ${
              activeGroup === group.key
                ? 'border-primary bg-primary/10'
                : 'border-border bg-card hover:bg-muted/50'
            }`}
            key={group.key}
            onClick={() => setActiveGroup(group.key)}
            type="button"
          >
            <span className="block text-2xl font-bold">{loading ? '—' : groupCount(group.key)}</span>
            <span className="mt-1 block font-semibold">{group.label}</span>
            <span className="mt-1 block text-xs text-muted-foreground">{group.description}</span>
          </button>
        ))}
      </section>

      <section className="space-y-4 rounded-xl border border-border bg-card p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className="text-sm font-medium">
            Offer product
            <select className="mt-1 h-11 w-full rounded-lg border border-input bg-background px-3" value={selectedProductId} onChange={event => setSelectedProductId(event.target.value)}>
              <option value="">Select a product</option>
              {products.map(product => <option key={product.id} value={product.id}>{product.name} · {formatPrice(Number(product.price) || 0)}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium">
            Past purchase
            <select className="mt-1 h-11 w-full rounded-lg border border-input bg-background px-3" value={purchasedProductId} onChange={event => setPurchasedProductId(event.target.value)}>
              <option value="">Any purchase</option>
              {purchaseProducts.map(product => <option key={product.id} value={product.id}>{product.name}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium">
            Search customers
            <input className="mt-1 h-11 w-full rounded-lg border border-input bg-background px-3" onChange={event => setSearch(event.target.value)} placeholder="Name, email, or campaign" value={search} />
          </label>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {quickFilters.map(filter => (
            <label className="text-sm font-medium" key={filter.key}>
              {filter.label}
              <select className="mt-1 h-11 w-full rounded-lg border border-input bg-background px-3" value={filters[filter.key] || ''} onChange={event => setFilters(current => ({ ...current, [filter.key]: event.target.value }))}>
                <option value="">Any</option>
                        {(DRINK_QUIZ_QUESTIONS.find(question => question.key === filter.key)?.options || []).map(option => (
                          <option key={option} value={option}>{option}</option>
                        ))}
              </select>
            </label>
          ))}
        </div>
        <div className="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
          <p aria-live="polite" className="text-sm text-muted-foreground">
            {matchedCount} matches on this page · {eligibleCount} eligible to email · {total} profiles total
            {purchasedProductName ? ` · Bought ${purchasedProductName}` : ''}
          </p>
          <Button
            className="gap-2 sm:min-w-64"
            disabled={!selectedProductId || !canSend || eligibleCount === 0 || Boolean(sendingEmail)}
            onClick={() => void sendDailyPickToGroup()}
            type="button"
          >
            <Send size={16} />
            {sendingEmail === 'group'
              ? `Sending ${sendProgress?.sent || 0} of ${sendProgress?.total || eligibleCount}`
              : `Email ${activeGroupLabel}`}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Email only: this sends to eligible, opted-in customers in the selected group. No social ads are published. Group counts are limited to the currently loaded page.
        </p>
      </section>

      {loading ? (
        <div aria-label="Loading customer profiles" className="space-y-3" role="status">
          {[0, 1, 2].map(item => (
            <div className="animate-pulse rounded-xl border border-border bg-card p-5" key={item}>
              <div className="h-5 w-40 rounded bg-muted" />
              <div className="mt-3 h-4 w-64 max-w-full rounded bg-muted" />
              <div className="mt-5 h-16 rounded bg-muted" />
            </div>
          ))}
        </div>
      ) : !filteredProfiles.length ? (
        <div className="rounded-xl border border-border bg-card p-8 text-center">
          <p className="font-semibold">{profiles.length ? 'No profile matches these filters.' : 'No opted-in quiz profiles yet.'}</p>
          <p className="mt-2 text-sm text-muted-foreground">A profile is saved only when a customer chooses marketing opt-in in the quiz.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredProfiles.map(profile => (
            <article className="rounded-xl border border-border bg-card p-4 sm:p-5" key={profile.email}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-lg font-semibold">{profile.first_name}</h2>
                  <p className="mt-1 break-all text-sm text-muted-foreground">{profile.email}</p>
                </div>
                <span className={`rounded-full px-3 py-1 text-xs font-semibold ${
                  profile.marketingEligible ? 'bg-emerald-700/10 text-emerald-800 dark:text-emerald-200' : 'bg-muted text-muted-foreground'
                }`}>
                  {profile.marketingStatus}
                </span>
              </div>

              <div className="mt-4 flex flex-wrap gap-2">
                {['occasion', 'drinkType', 'strength', 'taste', 'snack', 'budget'].map(key => (
                  profile.answers[key] ? (
                    <span className="rounded-full bg-muted px-3 py-1 text-xs font-medium" key={key}>
                      {profile.answers[key]}
                    </span>
                  ) : null
                ))}
              </div>

              <div className="mt-4 grid gap-4 border-t border-border pt-4 md:grid-cols-3">
                <section>
                  <h3 className="font-semibold">Recommended</h3>
                  {profile.recommendations.length ? (
                    <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
                      {profile.recommendations.map((pick, index) => (
                        <li key={`${pick.product_id}-${index}`}>{pick.name} · {formatPrice(Number(pick.price) || 0)}</li>
                      ))}
                    </ul>
                  ) : <p className="mt-2 text-sm text-muted-foreground">No recommendation history.</p>}
                </section>
                <section>
                  <h3 className="font-semibold">Purchases</h3>
                  <p className="mt-2 text-sm text-muted-foreground">
                    {profile.purchaseCount} orders · {formatPrice(profile.lifetimeSpend)}
                  </p>
                  {profile.purchasedProducts.length ? (
                    <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
                      {profile.purchasedProducts.map(product => (
                        <li key={product.product_id}>
                          {product.name} · {product.units} units · {formatPrice(product.spend)}
                        </li>
                      ))}
                    </ul>
                  ) : <p className="mt-2 text-sm text-muted-foreground">No matching paid orders.</p>}
                </section>
                <section>
                  <h3 className="font-semibold">Acquisition</h3>
                  <p className="mt-2 text-sm text-muted-foreground">Source: {profile.attribution_source || 'Direct'}</p>
                  <p className="mt-1 text-sm text-muted-foreground">Campaign: {profile.attribution_campaign || 'Direct'}</p>
                  {profile.attribution_content && <p className="mt-1 text-sm text-muted-foreground">Variant: {profile.attribution_content}</p>}
                  <p className="mt-2 text-xs text-muted-foreground">
                    Updated {new Date(profile.updated_at).toLocaleDateString()}
                  </p>
                </section>
              </div>
            </article>
          ))}
        </div>
      )}

      <footer className="flex items-center justify-between gap-3">
        <Button disabled={loading || offset === 0} onClick={() => setOffset(current => Math.max(0, current - pageSize))} type="button" variant="outline">
          <ChevronLeft size={16} /> Previous
        </Button>
        <span className="text-xs font-medium text-muted-foreground">
          {total ? `${offset + 1}–${Math.min(offset + pageSize, total)} of ${total}` : 'No profiles'}
        </span>
        <Button disabled={loading || offset + pageSize >= total} onClick={() => setOffset(current => current + pageSize)} type="button" variant="outline">
          Next <ChevronRight size={16} />
        </Button>
      </footer>

      <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs leading-5 text-amber-900 dark:text-amber-100">
        Sends are manual and limited to one email per customer each Nairobi day. Eligibility, product match, stock, unsubscribe status, and age checks are verified again for every recipient.
      </div>
    </main>
  );
}
