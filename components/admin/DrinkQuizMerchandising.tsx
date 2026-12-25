'use client';

import * as React from 'react';
import { AlertCircle, BarChart3, FlaskConical, LoaderCircle, Pause, Play, Save, Target, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAdmin } from '@/context/AdminContext';
import {
  DRINK_QUIZ_QUESTIONS,
  type DrinkQuizAnswers,
  type DrinkQuizExperimentAnswerKey,
  type DrinkQuizRuleAnswerKey
} from '@/lib/drinkQuiz';
import { formatPrice } from '@/lib/utils';

type CatalogProduct = {
  id: number;
  name: string;
  category?: string | null;
  brand?: string | null;
  price: number;
  stock?: number | null;
  hide_product?: boolean | null;
  status?: string | null;
  is_available_now?: boolean | null;
};

type QuizPreviewPick = {
  product: { id: number; name: string };
  price: number;
  size?: string;
  reason: string;
  adLabel?: string;
  kind: 'drink' | 'snack';
};

type QuizRule = {
  product_id: number;
  answer_key: DrinkQuizRuleAnswerKey;
  answer_value: string;
  priority: number;
  ad_label: string | null;
};

type SpendEntry = {
  id: string;
  source: string;
  campaign: string;
  spend_ksh: number | string;
  period_start: string;
  period_end: string;
};

type Performance = {
  days: number;
  attributionNote: string;
  warnings: string[];
  funnel: {
    startedSessions: number;
    completedSessions: number;
    recommendationSessions: number;
    addToCartSessions: number;
    buyNowSessions: number;
    deliveredSessions: number;
    completionRate: number;
    recommendationRate: number;
    addToCartRate: number;
    buyNowRate: number;
    deliveredOrderRate: number;
    medianCompletionSeconds: number | null;
  };
  questionFunnel: Array<{
    key: string;
    label: string;
    reachedSessions: number;
    answeredSessions: number;
    dropOffSessions: number;
    dropOffRate: number;
    medianAnswerSeconds: number | null;
  }>;
  experiments: Array<{
    id: string;
    name: string;
    hypothesis: string;
    answerKey: string;
    answerValue: string;
    status: 'running' | 'paused' | 'completed';
    createdAt: string;
    winnerVariant: 'A' | 'B' | null;
    decision: 'signal' | 'need_more_data' | 'inconclusive';
    variants: Record<'A' | 'B', {
      variant: 'A' | 'B';
      productId: number;
      productName: string;
      exposures: number;
      addToCartSessions: number;
      convertingSessions: number;
      deliveredOrders: number;
      unitsSold: number;
      conversionRate: number;
      confidenceInterval: { lower: number; upper: number } | null;
      revenue: number;
    }>;
  }>;
  totals: {
    recommendationSessions: number;
    deliveredOrders: number;
    deliveredRevenue: number;
    adSpendKsh: number;
  };
  products: Array<{
    productId: number;
    name: string;
    category: string | null;
    impressions: number;
    addToCart: number;
    deliveredOrders: number;
    unitsSold: number;
    revenue: number;
    averageRecommendedPrice: number | null;
    averagePaidPrice: number | null;
    conversionRate: number;
  }>;
  prices: Array<{
    productId: number;
    productName: string;
    shownPrice: number;
    impressions: number;
    deliveredOrders: number;
    conversionRate: number;
    revenue: number;
    averagePaidPrice: number | null;
  }>;
  ads: Array<{
    label: string;
    productId: number;
    productName: string;
    impressions: number;
    addToCart: number;
    deliveredOrders: number;
    revenue: number;
  }>;
  specifications: Array<{
    dimension: string;
    value: string;
    recommendationSessions: number;
    deliveredOrders: number;
    productRevenue: number;
    conversionRate: number;
  }>;
  campaigns: Array<{
    source: string;
    campaign: string;
    contentVariants: string[];
    recommendationSessions: number;
    addToCartSessions: number;
    deliveredOrders: number;
    acquiredCustomers: number;
    newCustomers: number;
    revenue: number;
    adSpendKsh: number;
    cacKsh: number | null;
  }>;
};

const EXPERIMENT_ANSWER_GROUPS = [
  { key: 'occasion', label: 'Occasion' },
  { key: 'drinkType', label: 'Drink style' },
  { key: 'taste', label: 'Taste preference' },
  { key: 'budget', label: 'Budget' },
  { key: 'strength', label: 'Alcohol preference' },
  { key: 'snack', label: 'Snack preference' }
] as const;

const RULE_ANSWER_GROUPS = [
  { key: 'occasion', label: 'Occasion' },
  { key: 'drinkType', label: 'Drink style' },
  { key: 'taste', label: 'Taste preference' },
  { key: 'budget', label: 'Budget' },
  { key: 'strength', label: 'Alcohol preference' },
  { key: 'snack', label: 'Snack preference' }
] as const;

function localDate(value: Date) {
  const offset = value.getTimezoneOffset() * 60_000;
  return new Date(value.getTime() - offset).toISOString().slice(0, 10);
}

function todaySpendDefaults() {
  const today = new Date();
  return {
    source: '',
    campaign: '',
    spend_ksh: '',
    period_start: `${localDate(today).slice(0, 7)}-01`,
    period_end: localDate(today)
  };
}

function StatCard({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4">
      <p className="text-xs font-bold uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-2 text-2xl font-black text-slate-950">{value}</p>
      <p className="mt-1 text-xs text-slate-500">{note}</p>
    </div>
  );
}

export default function DrinkQuizMerchandising() {
  const { permissions } = useAdmin();
  const dashboardPath = usePathname().startsWith('/admin/') ? '/admin' : '/lord';
  const [products, setProducts] = React.useState<CatalogProduct[]>([]);
  const [rules, setRules] = React.useState<QuizRule[]>([]);
  const [productSettings, setProductSettings] = React.useState<Record<string, { priority: number; ad_label: string }>>({});
  const [selectedProductId, setSelectedProductId] = React.useState('');
  const [productSearch, setProductSearch] = React.useState('');
  const [loadingCatalog, setLoadingCatalog] = React.useState(true);
  const [savingRules, setSavingRules] = React.useState(false);
  const [catalogError, setCatalogError] = React.useState('');
  const [ruleMessage, setRuleMessage] = React.useState('');
  const [days, setDays] = React.useState(30);
  const [performance, setPerformance] = React.useState<Performance | null>(null);
  const [loadingPerformance, setLoadingPerformance] = React.useState(true);
  const [performanceError, setPerformanceError] = React.useState('');
  const [performanceReloadKey, setPerformanceReloadKey] = React.useState(0);
  const [experimentName, setExperimentName] = React.useState('');
  const [experimentHypothesis, setExperimentHypothesis] = React.useState('');
  const [experimentAnswerKey, setExperimentAnswerKey] = React.useState<DrinkQuizExperimentAnswerKey>('drinkType');
  const [experimentAnswerValue, setExperimentAnswerValue] = React.useState('Beer or cider');
  const [experimentProductA, setExperimentProductA] = React.useState('');
  const [experimentProductB, setExperimentProductB] = React.useState('');
  const [experimentSaving, setExperimentSaving] = React.useState(false);
  const [experimentMessage, setExperimentMessage] = React.useState('');
  const [spend, setSpend] = React.useState<SpendEntry[]>([]);
  const [spendAccess, setSpendAccess] = React.useState(true);
  const [spendError, setSpendError] = React.useState('');
  const [savingSpend, setSavingSpend] = React.useState(false);
  const [spendForm, setSpendForm] = React.useState(todaySpendDefaults);
  const [previewAnswers, setPreviewAnswers] = React.useState<DrinkQuizAnswers>({
    occasion: 'A night in',
    partySize: 'Just me',
    strength: 'Medium (5–15% ABV)',
    drinkType: 'Wine or bubbles',
    adventure: 'Keep it familiar',
    taste: 'No preference',
    tomorrow: 'No, I have time to unwind',
    snack: 'No snack, thanks',
    budget: 'Over KSh 6,000'
  });
  const [previewPicks, setPreviewPicks] = React.useState<QuizPreviewPick[]>([]);
  const [previewError, setPreviewError] = React.useState('');
  const [previewLoading, setPreviewLoading] = React.useState(false);

  const selectedProduct = products.find(product => String(product.id) === selectedProductId);
  const selectedRules = rules.filter(rule => String(rule.product_id) === selectedProductId);
  const selectedPriority = productSettings[selectedProductId]?.priority ?? selectedRules[0]?.priority ?? 100;
  const selectedAdLabel = productSettings[selectedProductId]?.ad_label ?? selectedRules[0]?.ad_label ?? '';
  const matchingProducts = products
    .filter(product => `${product.name} ${product.brand || ''} ${product.category || ''}`.toLowerCase().includes(productSearch.toLowerCase()))
    .slice(0, 100);
  const configuredProductIds = new Set(rules.map(rule => rule.product_id));

  React.useEffect(() => {
    let active = true;
    async function loadCatalog() {
      setLoadingCatalog(true);
      setCatalogError('');
      try {
        const [productsResponse, rulesResponse] = await Promise.all([
          fetch('/api/admin/products?scope=inventory', { cache: 'no-store' }),
          fetch('/api/admin/drink-quiz', { cache: 'no-store' })
        ]);
        const [productsResult, rulesResult] = await Promise.all([
          productsResponse.json() as Promise<{ products?: CatalogProduct[]; error?: string }>,
          rulesResponse.json() as Promise<{ rules?: QuizRule[]; error?: string }>
        ]);
        if (!productsResponse.ok) throw new Error(productsResult.error || 'The catalog could not be loaded.');
        if (!rulesResponse.ok) throw new Error(rulesResult.error || 'Quiz merchandising rules could not be loaded.');
        if (!active) return;
        const nextProducts = productsResult.products || [];
        const nextRules = rulesResult.rules || [];
        setProducts(nextProducts);
        setRules(nextRules);
        setProductSettings(Object.fromEntries(nextRules.map(rule => [
          String(rule.product_id),
          { priority: rule.priority, ad_label: rule.ad_label || '' }
        ])));
        if (nextProducts.length) setSelectedProductId(current => current || String(nextProducts[0].id));
      } catch (error) {
        if (active) setCatalogError(error instanceof Error ? error.message : 'The catalog could not be loaded.');
      } finally {
        if (active) setLoadingCatalog(false);
      }
    }
    void loadCatalog();
    return () => { active = false; };
  }, []);

  React.useEffect(() => {
    let active = true;
    async function loadPerformance() {
      setLoadingPerformance(true);
      setPerformanceError('');
      try {
        const response = await fetch(`/api/admin/drink-quiz/performance?days=${days}`, { cache: 'no-store' });
        const result = await response.json() as Performance & { error?: string };
        if (!response.ok) throw new Error(result.error || 'Drink quiz performance could not be loaded.');
        if (active) setPerformance(result);
      } catch (error) {
        if (active) {
          setPerformance(null);
          setPerformanceError(error instanceof Error ? error.message : 'Drink quiz performance could not be loaded.');
        }
      } finally {
        if (active) setLoadingPerformance(false);
      }
    }
    void loadPerformance();
    return () => { active = false; };
  }, [days, performanceReloadKey]);

  React.useEffect(() => {
    let active = true;
    async function loadSpend() {
      try {
        const response = await fetch('/api/admin/drink-quiz/spend', { cache: 'no-store' });
        const result = await response.json() as { spend?: SpendEntry[]; error?: string };
        if (response.status === 403) {
          if (active) setSpendAccess(false);
          return;
        }
        if (!response.ok) throw new Error(result.error || 'Ad spend entries could not be loaded.');
        if (active) setSpend(result.spend || []);
      } catch (error) {
        if (active) setSpendError(error instanceof Error ? error.message : 'Ad spend entries could not be loaded.');
      }
    }
    void loadSpend();
    return () => { active = false; };
  }, []);

  function toggleAnswer(answerKey: DrinkQuizRuleAnswerKey, answerValue: string) {
    if (!selectedProduct) return;
    const alreadySelected = selectedRules.some(rule => rule.answer_key === answerKey && rule.answer_value === answerValue);
    setRules(current => {
      const withoutRule = current.filter(rule => !(rule.product_id === selectedProduct.id
        && rule.answer_key === answerKey && rule.answer_value === answerValue));
      return alreadySelected ? withoutRule : [
        ...withoutRule,
        {
          product_id: selectedProduct.id,
          answer_key: answerKey,
          answer_value: answerValue,
          priority: selectedPriority,
          ad_label: selectedAdLabel.trim() || null
        }
      ];
    });
    setRuleMessage('');
  }

  function updateSelectedRules(update: Partial<Pick<QuizRule, 'priority' | 'ad_label'>>) {
    if (!selectedProduct) return;
    setProductSettings(current => ({
      ...current,
      [selectedProductId]: {
        priority: update.priority ?? selectedPriority,
        ad_label: update.ad_label !== undefined ? update.ad_label || '' : selectedAdLabel
      }
    }));
    setRules(current => current.map(rule => rule.product_id === selectedProduct.id
      ? { ...rule, ...update }
      : rule));
  }

  async function saveRules() {
    setSavingRules(true);
    setRuleMessage('');
    try {
      const response = await fetch('/api/admin/drink-quiz', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rules })
      });
      const result = await response.json() as { error?: string; ruleCount?: number };
      if (!response.ok) throw new Error(result.error || 'Curated recommendations could not be saved.');
      setRuleMessage(`${result.ruleCount || 0} curated answer-to-product rules saved.`);
    } catch (error) {
      setRuleMessage(error instanceof Error ? error.message : 'Curated recommendations could not be saved.');
    } finally {
      setSavingRules(false);
    }
  }

  async function previewRecommendations() {
    setPreviewLoading(true);
    setPreviewError('');
    try {
      const response = await fetch('/api/drink-quiz', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ageConfirmed: true, answers: previewAnswers, marketingConsent: false })
      });
      const result = await response.json() as { recommendations?: QuizPreviewPick[]; error?: string };
      if (!response.ok) throw new Error(result.error || 'Quiz picks could not be previewed.');
      setPreviewPicks(result.recommendations || []);
    } catch (error) {
      setPreviewError(error instanceof Error ? error.message : 'Quiz picks could not be previewed.');
    } finally {
      setPreviewLoading(false);
    }
  }

  async function saveSpend(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingSpend(true);
    setSpendError('');
    try {
      const response = await fetch('/api/admin/drink-quiz/spend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...spendForm,
          spend_ksh: Number(spendForm.spend_ksh)
        })
      });
      const result = await response.json() as { spend?: SpendEntry; error?: string };
      if (!response.ok || !result.spend) throw new Error(result.error || 'Ad spend could not be saved.');
      setSpend(current => [
        result.spend!,
        ...current.filter(row => row.id !== result.spend!.id
          && !(row.source === result.spend!.source && row.campaign === result.spend!.campaign
            && row.period_start === result.spend!.period_start && row.period_end === result.spend!.period_end))
      ]);
      setSpendForm(todaySpendDefaults());
    } catch (error) {
      setSpendError(error instanceof Error ? error.message : 'Ad spend could not be saved.');
    } finally {
      setSavingSpend(false);
    }
  }

  async function deleteSpend(id: string) {
    setSpendError('');
    try {
      const response = await fetch(`/api/admin/drink-quiz/spend?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Ad spend could not be removed.');
      setSpend(current => current.filter(row => row.id !== id));
    } catch (error) {
      setSpendError(error instanceof Error ? error.message : 'Ad spend could not be removed.');
    }
  }

  async function createExperiment(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setExperimentSaving(true);
    setExperimentMessage('');
    try {
      const response = await fetch('/api/admin/drink-quiz/experiments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: experimentName,
          hypothesis: experimentHypothesis,
          answer_key: experimentAnswerKey,
          answer_value: experimentAnswerValue,
          product_a_id: Number(experimentProductA),
          product_b_id: Number(experimentProductB)
        })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'The A/B test could not be started.');
      setExperimentName('');
      setExperimentHypothesis('');
      setExperimentMessage('A/B test started. Only analytics-consented quiz sessions that match the selected answer are included.');
      setPerformanceReloadKey(value => value + 1);
    } catch (error) {
      setExperimentMessage(error instanceof Error ? error.message : 'The A/B test could not be started.');
    } finally {
      setExperimentSaving(false);
    }
  }

  async function updateExperimentStatus(id: string, status: 'running' | 'paused' | 'completed') {
    setExperimentMessage('');
    try {
      const response = await fetch('/api/admin/drink-quiz/experiments', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, status })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'The A/B test could not be updated.');
      setExperimentMessage(`A/B test ${status === 'completed' ? 'completed' : status}.`);
      setPerformanceReloadKey(value => value + 1);
    } catch (error) {
      setExperimentMessage(error instanceof Error ? error.message : 'The A/B test could not be updated.');
    }
  }

  const canManageMarketing = permissions.can_manage_marketing === true || permissions.is_administrator === true;
  const experimentQuestion = DRINK_QUIZ_QUESTIONS.find(question => question.key === experimentAnswerKey);
  const variantProductInputs = [
    { label: 'Variant A', value: experimentProductA, onChange: setExperimentProductA },
    { label: 'Variant B', value: experimentProductB, onChange: setExperimentProductB }
  ];
  const performanceInsights = performance ? [
    ...(performance.funnel.startedSessions >= 20 && performance.funnel.completionRate < 50
      ? ['Fewer than half of tracked quiz starts reached completion. Review the first questions and mobile load experience.']
      : []),
    ...(performance.funnel.recommendationSessions >= 20 && performance.funnel.addToCartRate < 5
      ? ['Recommendation-to-cart activity is low. Review product relevance, displayed prices, and placement labels before increasing ad spend.']
      : []),
    ...(performance.funnel.addToCartSessions >= 10 && performance.funnel.deliveredSessions === 0
      ? ['Carts have not yet matched a delivered order. Check pending and paid orders plus checkout or delivery friction; delivery-only reporting can lag.']
      : []),
    ...(performance.questionFunnel.find(question => question.reachedSessions >= 20 && question.dropOffRate >= 30)
      ? [`${performance.questionFunnel.find(question => question.reachedSessions >= 20 && question.dropOffRate >= 30)?.key} has the largest measured quiz-step drop-off. Review that question’s wording and answer options.`]
      : []),
    ...(!performance.funnel.startedSessions
      ? ['No consented quiz-start events were recorded in this window. Check traffic and analytics-consent coverage before interpreting conversion.']
      : [])
  ] : [];

  return (
    <main className="mx-auto max-w-7xl space-y-8 p-4 sm:p-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-violet-700"><Target size={18} /><p className="text-xs font-black uppercase tracking-[0.2em]">Growth · Find Your Pour</p></div>
          <h1 className="mt-2 text-3xl font-black text-slate-950">Quiz merchandising & conversion</h1>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">Choose the exact in-stock products to feature for quiz answers, label each placement, then compare recommendations with delivered sales and recorded ad spend.</p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          {canManageMarketing && (
            <Link className="inline-flex min-h-10 items-center rounded-xl bg-emerald-700 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-800" href={`${dashboardPath}/drink-quiz/profiles`}>
              Customer profiles & daily picks
            </Link>
          )}
          <label className="text-sm font-bold text-slate-700">
            Report window
            <select className="ml-2 rounded-xl border border-slate-300 bg-white px-3 py-2" value={days} onChange={event => setDays(Number(event.target.value))}>
              {[7, 30, 60, 90].map(day => <option key={day} value={day}>Last {day} days</option>)}
            </select>
          </label>
        </div>
      </header>

      <section className="rounded-3xl border border-violet-100 bg-violet-50/60 p-5 sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-black text-slate-950">Choose products for quiz answers</h2>
            <p className="mt-1 text-sm text-slate-600">Matching products are ranked ahead of automatic picks. Stock, alcohol strength and the customer’s budget still apply.</p>
          </div>
          <span className="rounded-full bg-white px-3 py-1 text-xs font-black text-violet-900">{configuredProductIds.size} products · {rules.length} rules</span>
        </div>

        {catalogError && <p className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800" role="alert">{catalogError}</p>}
        {loadingCatalog ? (
          <p className="mt-5 flex items-center gap-2 text-sm text-slate-600"><LoaderCircle className="animate-spin" size={16} /> Loading catalog and quiz rules…</p>
        ) : !catalogError && (
          <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(240px,0.8fr)_minmax(0,1.4fr)]">
            <div className="space-y-3">
              <label className="block text-xs font-black uppercase tracking-wide text-slate-600" htmlFor="quiz-product-search">Find a catalog product</label>
              <input id="quiz-product-search" className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm" placeholder="Search name, brand, or category" value={productSearch} onChange={event => setProductSearch(event.target.value)} />
              <div className="max-h-96 space-y-2 overflow-auto rounded-2xl border border-slate-200 bg-white p-2">
                {matchingProducts.map(product => (
                  <button
                    className={`w-full rounded-xl px-3 py-3 text-left ${selectedProductId === String(product.id) ? 'bg-violet-100 ring-1 ring-violet-300' : 'hover:bg-slate-50'}`}
                    key={product.id}
                    onClick={() => setSelectedProductId(String(product.id))}
                    type="button"
                  >
                    <span className="block text-sm font-bold text-slate-900">{product.name}</span>
                    <span className="mt-1 block text-xs text-slate-500">{product.category || product.brand || 'Catalog item'} · {formatPrice(Number(product.price) || 0)} · {configuredProductIds.has(product.id) ? 'Curated' : 'Automatic'}</span>
                  </button>
                ))}
                {!matchingProducts.length && <p className="p-3 text-sm text-slate-500">No catalog products match that search.</p>}
              </div>
            </div>

            {selectedProduct ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
                  <div>
                    <h3 className="text-lg font-black text-slate-950">{selectedProduct.name}</h3>
                    <p className="mt-1 text-xs text-slate-500">{selectedProduct.category || selectedProduct.brand || 'Catalog item'} · {formatPrice(Number(selectedProduct.price) || 0)}</p>
                  </div>
                  <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800">Stock and budget checked live</span>
                </div>
                <div className="grid gap-4 py-4 sm:grid-cols-2">
                  <label className="text-xs font-bold text-slate-600">
                    Recommendation priority (1 is highest)
                    <input className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-3 text-sm" type="number" min={1} max={1000} value={selectedPriority} onChange={event => updateSelectedRules({ priority: Math.min(1000, Math.max(1, Number(event.target.value) || 100)) })} />
                  </label>
                  <label className="text-xs font-bold text-slate-600">
                    Ad / placement label
                    <input className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-3 text-sm" maxLength={120} placeholder="e.g. Taste of South Africa" value={selectedAdLabel} onChange={event => updateSelectedRules({ ad_label: event.target.value || null })} />
                  </label>
                </div>
                <p className="mb-3 text-xs leading-5 text-slate-500">Set up answer rules independently. For example, tag a Coke or energy drink with “No alcohol,” and tag your preferred bottle with “Wine or bubbles.” A featured alcoholic item will never be shown for “No alcohol.”</p>
                <div className="space-y-4">
                  {RULE_ANSWER_GROUPS.map(group => {
                    const question = DRINK_QUIZ_QUESTIONS.find(item => item.key === group.key);
                    return (
                      <fieldset className="rounded-xl border border-slate-200 p-3" key={group.key}>
                        <legend className="px-1 text-xs font-black uppercase tracking-wide text-slate-700">{group.label}</legend>
                        <div className="grid gap-2 sm:grid-cols-2">
                          {(question?.options || []).map(answer => (
                            <label className="flex cursor-pointer items-start gap-2 rounded-lg bg-slate-50 p-2 text-xs leading-5 text-slate-700" key={answer}>
                              <input
                                checked={selectedRules.some(rule => rule.answer_key === group.key && rule.answer_value === answer)}
                                className="mt-1 accent-violet-700"
                                onChange={() => toggleAnswer(group.key, answer)}
                                type="checkbox"
                              />
                              <span>{answer}</span>
                            </label>
                          ))}
                        </div>
                      </fieldset>
                    );
                  })}
                </div>
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-slate-500">{selectedRules.length} answer rules for this product</p>
                  <button className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-violet-700 px-4 font-black text-white hover:bg-violet-800 disabled:opacity-50" disabled={savingRules} onClick={() => void saveRules()} type="button">
                    {savingRules ? <LoaderCircle className="animate-spin" size={16} /> : <Save size={16} />} Save quiz sorting
                  </button>
                </div>
                {ruleMessage && <p className="mt-3 rounded-lg bg-slate-50 p-3 text-sm text-slate-700" role="status">{ruleMessage}</p>}
              </div>
            ) : <p className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-500">Select a product to configure its quiz matches.</p>}
          </div>
        )}
      </section>

      <section className="rounded-3xl border border-sky-100 bg-sky-50/60 p-5 sm:p-7">
        <h2 className="text-xl font-black text-slate-950">Preview the actual customer picks</h2>
        <p className="mt-1 text-sm text-slate-600">This checks the live quiz API, saved rules, catalog visibility, stock and price limits—without saving customer data.</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {(['occasion', 'drinkType', 'taste', 'budget', 'strength', 'snack'] as const).map(key => {
            const question = DRINK_QUIZ_QUESTIONS.find(item => item.key === key);
            return (
              <label className="text-xs font-bold text-slate-600" key={key}>
                {question?.title}
                <select
                  className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
                  onChange={event => setPreviewAnswers(current => ({ ...current, [key]: event.target.value }))}
                  value={previewAnswers[key]}
                >
                  {(question?.options || []).map(option => <option key={option} value={option}>{option}</option>)}
                </select>
              </label>
            );
          })}
          <button className="inline-flex min-h-11 items-center justify-center gap-2 self-end rounded-xl bg-sky-800 px-4 font-black text-white hover:bg-sky-900 disabled:opacity-50" disabled={previewLoading} onClick={() => void previewRecommendations()} type="button">
            {previewLoading ? <LoaderCircle className="animate-spin" size={16} /> : <Target size={16} />} Preview live picks
          </button>
        </div>
        {previewError && <p className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800" role="alert">{previewError}</p>}
        {previewPicks.length > 0 && (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {previewPicks.map((pick, index) => (
              <article className="rounded-xl border border-slate-200 bg-white p-4" key={`${pick.product.id}-${pick.size || index}`}>
                <p className="text-xs font-black uppercase tracking-wide text-sky-800">{pick.kind === 'snack' ? 'Snack' : `Pick ${index + 1}`}{pick.adLabel ? ` · ${pick.adLabel}` : ''}</p>
                <h3 className="mt-1 font-black text-slate-950">{pick.product.name}</h3>
                <p className="mt-1 text-sm font-bold">{formatPrice(pick.price)}{pick.size ? ` · ${pick.size}` : ''}</p>
                <p className="mt-1 text-xs text-slate-500">{pick.reason}</p>
              </article>
            ))}
          </div>
        )}
        {!previewLoading && !previewError && previewPicks.length === 0 && <p className="mt-3 text-xs text-slate-500">Choose answers and preview to see what the customer will get.</p>}
      </section>

      <section className="space-y-4">
        <div className="flex items-center gap-2"><BarChart3 className="text-violet-700" size={20} /><h2 className="text-xl font-black text-slate-950">What converts to delivered sales</h2></div>
        {performanceError && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800" role="alert">{performanceError}</p>}
        {loadingPerformance ? (
          <p className="flex items-center gap-2 text-sm text-slate-600"><LoaderCircle className="animate-spin" size={16} /> Calculating quiz-attributed performance…</p>
        ) : performance && (
          <>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard label="Recommendation sessions" value={performance.totals.recommendationSessions.toLocaleString()} note={`${performance.days}-day report window`} />
              <StatCard label="Delivered orders" value={performance.totals.deliveredOrders.toLocaleString()} note="Matched to a tracked quiz session" />
              <StatCard label="Delivered order revenue" value={formatPrice(performance.totals.deliveredRevenue)} note="Includes the full delivered order total" />
              <StatCard label="Recorded ad spend" value={formatPrice(performance.totals.adSpendKsh)} note="Manually entered campaign spend" />
            </div>
            {performance.warnings.length > 0 && (
              <div className="space-y-2" role="status">
                {performance.warnings.map(warning => <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" key={warning}>{warning}</p>)}
              </div>
            )}
            <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
              <div className="rounded-2xl border border-slate-200 bg-white p-4">
                <h3 className="font-black text-slate-950">Quiz funnel</h3>
                <p className="mt-1 text-xs text-slate-500">Each step counts unique quiz sessions with analytics consent.</p>
                <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
                  {[
                    ['Started', performance.funnel.startedSessions, null],
                    ['Completed', performance.funnel.completedSessions, `${performance.funnel.completionRate}%`],
                    ['Recommendations', performance.funnel.recommendationSessions, `${performance.funnel.recommendationRate}% of completed`],
                    ['Added to cart', performance.funnel.addToCartSessions, `${performance.funnel.addToCartRate}% of recommendations`],
                    ['Buy now → checkout', performance.funnel.buyNowSessions, `${performance.funnel.buyNowRate}% of recommendations`],
                    ['Delivered', performance.funnel.deliveredSessions, `${performance.funnel.deliveredOrderRate}% of recommendations`]
                  ].map(([label, count, rate]) => (
                    <div className="rounded-xl bg-slate-50 p-3" key={String(label)}>
                      <p className="text-[10px] font-black uppercase tracking-wide text-slate-500">{label}</p>
                      <p className="mt-1 text-xl font-black text-slate-950">{Number(count).toLocaleString()}</p>
                      {rate && <p className="mt-1 text-[10px] text-slate-500">{rate}</p>}
                    </div>
                  ))}
                </div>
                {performance.funnel.medianCompletionSeconds !== null && <p className="mt-3 text-xs text-slate-500">Median time from start to completion: {performance.funnel.medianCompletionSeconds}s.</p>}
              </div>
              <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4">
                <h3 className="font-black text-slate-950">What to investigate</h3>
                {performanceInsights.length
                  ? <ul className="mt-2 space-y-2 text-sm leading-5 text-slate-700">{performanceInsights.map(insight => <li key={insight}>• {insight}</li>)}</ul>
                  : <p className="mt-2 text-sm leading-5 text-slate-600">No large, obvious funnel drop-off in this window. Compare product and campaign detail before changing the flow.</p>}
                <p className="mt-3 text-[11px] leading-4 text-slate-500">Guidance is directional and appears only after minimum activity; it is not proof of cause.</p>
              </div>
            </div>
            <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
              <h3 className="p-4 pb-0 font-black text-slate-950">Where quiz takers stop</h3>
              <p className="px-4 pt-1 text-xs text-slate-500">A question counts as answered when the customer continues. Drop-off is measured against sessions that reached that step.</p>
              <table className="w-full min-w-[700px] text-left text-sm">
                <thead className="text-xs uppercase text-slate-500"><tr><th className="p-3">Question</th><th className="p-3">Reached</th><th className="p-3">Answered</th><th className="p-3">Step drop-off</th><th className="p-3">Median answer time</th></tr></thead>
                <tbody className="divide-y divide-slate-100">{performance.questionFunnel.map(question => (
                  <tr key={question.key}>
                    <td className="max-w-md p-3 font-bold">{question.label}</td>
                    <td className="p-3">{question.reachedSessions}</td>
                    <td className="p-3">{question.answeredSessions}</td>
                    <td className="p-3">{question.dropOffSessions} · {question.dropOffRate}%</td>
                    <td className="p-3">{question.medianAnswerSeconds === null ? '—' : `${question.medianAnswerSeconds}s`}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
            <div id="experiments" className="scroll-mt-6 space-y-4 rounded-3xl border border-fuchsia-100 bg-fuchsia-50/40 p-4 sm:p-6">
              <div className="flex items-start gap-3">
                <FlaskConical className="mt-1 shrink-0 text-fuchsia-800" size={20} />
                <div>
                  <h3 className="text-xl font-black text-slate-950">Quiz A/B tests</h3>
                  <p className="mt-1 max-w-3xl text-sm leading-5 text-slate-600">Compare two products with a stable 50/50 split for customers who choose the same answer. Only analytics-consented sessions that match the answer and actually see the tested product count.</p>
                </div>
              </div>
              {canManageMarketing && !performance.experiments.some(experiment => experiment.status === 'running') && (
                <form className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:grid-cols-2 xl:grid-cols-3" onSubmit={event => void createExperiment(event)}>
                  <label className="text-xs font-bold text-slate-700">Test name
                    <input className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-3 text-sm" required maxLength={120} value={experimentName} onChange={event => setExperimentName(event.target.value)} />
                  </label>
                  <label className="text-xs font-bold text-slate-700">Hypothesis
                    <input className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-3 text-sm" required maxLength={500} placeholder="Why might one product convert better?" value={experimentHypothesis} onChange={event => setExperimentHypothesis(event.target.value)} />
                  </label>
                  <label className="text-xs font-bold text-slate-700">Only for this answer
                    <select className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-3 text-sm" value={experimentAnswerKey} onChange={event => {
                      if (!EXPERIMENT_ANSWER_GROUPS.some(group => group.key === event.target.value)) return;
                      const nextKey = event.target.value as DrinkQuizExperimentAnswerKey;
                      setExperimentAnswerKey(nextKey);
                      setExperimentAnswerValue(String(DRINK_QUIZ_QUESTIONS.find(question => question.key === nextKey)?.options[0] || ''));
                    }}>
                      {EXPERIMENT_ANSWER_GROUPS.map(group => <option key={group.key} value={group.key}>{group.label}</option>)}
                    </select>
                    <select className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-3 text-sm" value={experimentAnswerValue} onChange={event => setExperimentAnswerValue(event.target.value)}>
                      {(experimentQuestion?.options || []).map(option => <option key={option} value={option}>{option}</option>)}
                    </select>
                  </label>
                  {variantProductInputs.map(({ label, value, onChange }) => (
                    <label className="text-xs font-bold text-slate-700" key={label}>{label} · featured product
                      <select className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-3 text-sm" required value={value} onChange={event => onChange(event.target.value)}>
                        <option value="">Choose a product</option>
                        {products.map(product => <option key={product.id} value={product.id}>{product.name} · {formatPrice(Number(product.price) || 0)}</option>)}
                      </select>
                    </label>
                  ))}
                  <div className="flex items-end">
                    <button className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-fuchsia-800 px-4 font-black text-white hover:bg-fuchsia-900 disabled:opacity-50" disabled={experimentSaving || !products.length || experimentProductA === experimentProductB && Boolean(experimentProductA)} type="submit">
                      {experimentSaving ? <LoaderCircle className="animate-spin" size={16} /> : <FlaskConical size={16} />} Start A/B test
                    </button>
                  </div>
                </form>
              )}
              {experimentMessage && <p className="rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-700" role="status">{experimentMessage}</p>}
              {!performance.experiments.length
                ? <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">No A/B tests are available yet. Apply the experiment migration if this message remains after deployment.</p>
                : performance.experiments.map(experiment => (
                  <article className="rounded-2xl border border-slate-200 bg-white p-4" key={experiment.id}>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="font-black text-slate-950">{experiment.name}</h4>
                          <span className={`rounded-full px-2 py-1 text-[10px] font-black uppercase ${experiment.status === 'running' ? 'bg-emerald-100 text-emerald-800' : experiment.status === 'paused' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600'}`}>{experiment.status}</span>
                        </div>
                        <p className="mt-1 text-sm text-slate-700">{experiment.hypothesis}</p>
                        <p className="mt-1 text-xs text-slate-500">Audience: {experiment.answerKey} = {experiment.answerValue} · Report window: {performance.days} days</p>
                      </div>
                      {canManageMarketing && experiment.status !== 'completed' && (
                        <div className="flex gap-2">
                          {experiment.status === 'running'
                            ? <button className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-amber-300 px-3 text-xs font-bold text-amber-900" onClick={() => void updateExperimentStatus(experiment.id, 'paused')} type="button"><Pause size={14} /> Pause</button>
                            : <button className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-emerald-300 px-3 text-xs font-bold text-emerald-900" onClick={() => void updateExperimentStatus(experiment.id, 'running')} type="button"><Play size={14} /> Resume</button>}
                          <button className="min-h-9 rounded-lg border border-slate-300 px-3 text-xs font-bold text-slate-700" onClick={() => void updateExperimentStatus(experiment.id, 'completed')} type="button">Complete</button>
                        </div>
                      )}
                    </div>
                    <div className="mt-4 grid gap-3 md:grid-cols-2">
                      {(['A', 'B'] as const).map(variant => {
                        const result = experiment.variants[variant];
                        return (
                          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3" key={variant}>
                            <p className="text-xs font-black uppercase tracking-wide text-fuchsia-900">Variant {variant} · {result.productName}</p>
                            <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
                              <p>Exposed: <strong>{result.exposures}</strong></p>
                              <p>Cart sessions: <strong>{result.addToCartSessions}</strong></p>
                              <p>Delivered orders: <strong>{result.deliveredOrders}</strong></p>
                              <p>Product units: <strong>{result.unitsSold}</strong></p>
                              <p>Delivered conversion: <strong>{result.conversionRate}%</strong></p>
                              <p>Product revenue: <strong>{formatPrice(result.revenue)}</strong></p>
                            </div>
                            <p className="mt-2 text-[11px] text-slate-500">95% Wilson interval: {result.confidenceInterval ? `${result.confidenceInterval.lower}%–${result.confidenceInterval.upper}%` : 'Not enough exposures to estimate'}</p>
                          </div>
                        );
                      })}
                    </div>
                    <p className="mt-3 rounded-lg bg-fuchsia-50 p-3 text-xs leading-5 text-fuchsia-950">
                      {experiment.decision === 'signal'
                        ? `Variant ${experiment.winnerVariant} has a separated conversion-interval signal. Confirm over a longer window before treating it as a reliable winner.`
                        : experiment.decision === 'need_more_data'
                          ? 'Collect more data: at least 100 exposed sessions per variant are required before comparing intervals.'
                          : 'No clear conversion signal yet: the 95% Wilson intervals overlap.'}
                    </p>
                  </article>
                ))}
            </div>
            <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
              <table className="w-full min-w-[850px] text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="p-3">Recommended product</th><th className="p-3">Shown</th><th className="p-3">Added to cart</th><th className="p-3">Delivered orders</th><th className="p-3">Conversion</th><th className="p-3">Average pick → paid price</th><th className="p-3">Product revenue</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {performance.products.map(row => (
                    <tr key={row.productId}>
                      <td className="p-3"><span className="font-bold text-slate-900">{row.name}</span><span className="block text-xs text-slate-500">{row.category || 'Catalog item'}</span></td>
                      <td className="p-3">{row.impressions}</td><td className="p-3">{row.addToCart}</td><td className="p-3">{row.deliveredOrders} · {row.unitsSold} units</td><td className="p-3">{row.conversionRate}%</td>
                      <td className="p-3">{row.averageRecommendedPrice === null ? '—' : formatPrice(row.averageRecommendedPrice)} → {row.averagePaidPrice === null ? '—' : formatPrice(row.averagePaidPrice)}</td><td className="p-3 font-bold">{formatPrice(row.revenue)}</td>
                    </tr>
                  ))}
                  {!performance.products.length && <tr><td className="p-4 text-slate-500" colSpan={7}>No consented quiz recommendation events in this period yet.</td></tr>}
                </tbody>
              </table>
            </div>

            <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
              <h3 className="p-4 pb-0 font-black text-slate-900">Conversion by shown price</h3>
              <table className="w-full min-w-[700px] text-left text-sm"><thead className="text-xs uppercase text-slate-500"><tr><th className="p-3">Product</th><th className="p-3">Shown price</th><th className="p-3">Shown</th><th className="p-3">Delivered orders</th><th className="p-3">Conversion</th><th className="p-3">Average paid price</th><th className="p-3">Matched revenue</th></tr></thead><tbody className="divide-y divide-slate-100">{performance.prices.map((row, index) => <tr key={`${row.productId}-${row.shownPrice}-${index}`}><td className="p-3 font-bold">{row.productName}</td><td className="p-3">{formatPrice(row.shownPrice)}</td><td className="p-3">{row.impressions}</td><td className="p-3">{row.deliveredOrders}</td><td className="p-3">{row.conversionRate}%</td><td className="p-3">{row.averagePaidPrice === null ? '—' : formatPrice(row.averagePaidPrice)}</td><td className="p-3 font-bold">{formatPrice(row.revenue)}</td></tr>)}{!performance.prices.length && <tr><td className="p-3 text-slate-500" colSpan={7}>No displayed-price performance recorded yet.</td></tr>}</tbody></table>
            </div>

            <div className="grid gap-4 xl:grid-cols-2">
              <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
                <h3 className="p-4 pb-0 font-black text-slate-900">Ad / placement performance</h3>
                <table className="w-full min-w-[540px] text-left text-sm"><thead className="text-xs uppercase text-slate-500"><tr><th className="p-3">Label</th><th className="p-3">Shown</th><th className="p-3">Cart</th><th className="p-3">Delivered</th><th className="p-3">Revenue</th></tr></thead><tbody className="divide-y divide-slate-100">{performance.ads.map((row, index) => <tr key={`${row.productId}-${row.label}-${index}`}><td className="p-3"><span className="font-bold">{row.label}</span><span className="block text-xs text-slate-500">{row.productName}</span></td><td className="p-3">{row.impressions}</td><td className="p-3">{row.addToCart}</td><td className="p-3">{row.deliveredOrders}</td><td className="p-3 font-bold">{formatPrice(row.revenue)}</td></tr>)}{!performance.ads.length && <tr><td className="p-3 text-slate-500" colSpan={5}>Label curated products to compare placements.</td></tr>}</tbody></table>
              </div>
              <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
                <h3 className="p-4 pb-0 font-black text-slate-900">Converting quiz specifications</h3>
                <table className="w-full min-w-[540px] text-left text-sm"><thead className="text-xs uppercase text-slate-500"><tr><th className="p-3">Answer</th><th className="p-3">Recommendation sessions</th><th className="p-3">Delivered orders</th><th className="p-3">Conversion</th><th className="p-3">Product revenue</th></tr></thead><tbody className="divide-y divide-slate-100">{performance.specifications.map(row => <tr key={`${row.dimension}-${row.value}`}><td className="p-3"><span className="block text-[10px] font-black uppercase text-slate-500">{row.dimension}</span><span className="font-bold">{row.value}</span></td><td className="p-3">{row.recommendationSessions}</td><td className="p-3">{row.deliveredOrders}</td><td className="p-3">{row.conversionRate}%</td><td className="p-3 font-bold">{formatPrice(row.productRevenue)}</td></tr>)}{!performance.specifications.length && <tr><td className="p-3 text-slate-500" colSpan={5}>No quiz specifications recorded for this period.</td></tr>}</tbody></table>
              </div>
            </div>

            <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
              <h3 className="p-4 pb-0 font-black text-slate-900">Campaign attribution & customer acquisition cost</h3>
              <table className="w-full min-w-[900px] text-left text-sm"><thead className="text-xs uppercase text-slate-500"><tr><th className="p-3">Source / campaign</th><th className="p-3">Quiz sessions</th><th className="p-3">Cart sessions</th><th className="p-3">New customers</th><th className="p-3">Delivered orders</th><th className="p-3">Revenue</th><th className="p-3">Ad spend</th><th className="p-3">CAC / new customer</th></tr></thead><tbody className="divide-y divide-slate-100">{performance.campaigns.map((row, index) => <tr key={`${row.source}-${row.campaign}-${index}`}><td className="p-3"><span className="font-bold">{row.source}</span><span className="block text-xs text-slate-500">{row.campaign}{row.contentVariants.length ? ` · ${row.contentVariants.join(', ')}` : ''}</span></td><td className="p-3">{row.recommendationSessions}</td><td className="p-3">{row.addToCartSessions}</td><td className="p-3">{row.newCustomers}</td><td className="p-3">{row.deliveredOrders}</td><td className="p-3 font-bold">{formatPrice(row.revenue)}</td><td className="p-3">{formatPrice(row.adSpendKsh)}</td><td className="p-3 font-black">{row.cacKsh === null ? '—' : formatPrice(row.cacKsh)}</td></tr>)}{!performance.campaigns.length && <tr><td className="p-3 text-slate-500" colSpan={8}>No campaign or quiz-attributed deliveries recorded in this period.</td></tr>}</tbody></table>
              <p className="px-4 pb-4 pt-2 text-xs leading-5 text-slate-500">{performance.attributionNote}</p>
            </div>
          </>
        )}
      </section>

      {canManageMarketing && spendAccess && (
        <section className="rounded-3xl border border-slate-200 bg-white p-5 sm:p-7">
          <h2 className="text-xl font-black text-slate-950">Record ad spend for CAC</h2>
          <p className="mt-1 text-sm leading-6 text-slate-600">Use the same source and campaign names as your ad links’ <code>utm_source</code> and <code>utm_campaign</code>. Spend is prorated across overlapping report days.</p>
          {spendError && <p className="mt-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800" role="alert"><AlertCircle className="mt-0.5 shrink-0" size={16} />{spendError}</p>}
          <form className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-5" onSubmit={event => void saveSpend(event)}>
            <input aria-label="Ad source" className="min-h-11 rounded-xl border border-slate-300 px-3 text-sm" maxLength={100} onChange={event => setSpendForm(current => ({ ...current, source: event.target.value }))} placeholder="Source (e.g. Instagram)" required value={spendForm.source} />
            <input aria-label="Campaign name" className="min-h-11 rounded-xl border border-slate-300 px-3 text-sm" maxLength={120} onChange={event => setSpendForm(current => ({ ...current, campaign: event.target.value }))} placeholder="Campaign / UTM campaign" required value={spendForm.campaign} />
            <input aria-label="Ad spend in Kenyan shillings" className="min-h-11 rounded-xl border border-slate-300 px-3 text-sm" min={0} max={100000000} onChange={event => setSpendForm(current => ({ ...current, spend_ksh: event.target.value }))} placeholder="Spend (KSh)" required step="0.01" type="number" value={spendForm.spend_ksh} />
            <input aria-label="Spend period start" className="min-h-11 rounded-xl border border-slate-300 px-3 text-sm" onChange={event => setSpendForm(current => ({ ...current, period_start: event.target.value }))} required type="date" value={spendForm.period_start} />
            <input aria-label="Spend period end" className="min-h-11 rounded-xl border border-slate-300 px-3 text-sm" onChange={event => setSpendForm(current => ({ ...current, period_end: event.target.value }))} required type="date" value={spendForm.period_end} />
            <button className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-slate-950 px-4 text-sm font-black text-white disabled:opacity-50 sm:col-span-2 xl:col-span-5 xl:justify-self-end" disabled={savingSpend} type="submit">{savingSpend ? <LoaderCircle className="animate-spin" size={16} /> : <Save size={16} />} Save ad spend</button>
          </form>
          <div className="mt-5 divide-y divide-slate-100 rounded-xl border border-slate-200">
            {spend.map(row => <div className="flex flex-wrap items-center justify-between gap-3 p-3" key={row.id}><div><p className="text-sm font-bold text-slate-900">{row.source} · {row.campaign}</p><p className="text-xs text-slate-500">{row.period_start} to {row.period_end}</p></div><div className="flex items-center gap-3"><span className="text-sm font-black">{formatPrice(Number(row.spend_ksh))}</span><button aria-label={`Remove ${row.campaign} spend`} className="rounded-lg p-2 text-rose-700 hover:bg-rose-50" onClick={() => void deleteSpend(row.id)} type="button"><Trash2 size={16} /></button></div></div>)}
            {!spend.length && <p className="p-3 text-sm text-slate-500">No ad spend entries recorded yet.</p>}
          </div>
        </section>
      )}
    </main>
  );
}
