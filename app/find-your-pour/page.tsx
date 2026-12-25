'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ArrowRight, Check, ChevronLeft, LoaderCircle, RotateCcw, ShoppingBag, Sparkles } from 'lucide-react';
import { useCart } from '@/context/CartContext';
import { trackEvent } from '@/lib/analyticsSdk';
import { isAllowed } from '@/lib/consentService';
import {
  DRINK_QUIZ_VISIBLE_QUESTIONS,
  DRINK_QUIZ_QUESTIONS,
  type DrinkQuizAnswers,
  type DrinkQuizExperimentAnswerKey,
  type DrinkQuizPick
} from '@/lib/drinkQuiz';

type QuizRecommendation = DrinkQuizPick & {
  product: DrinkQuizPick['product'] & {
    image_url?: string;
    description?: string;
    category?: string;
    stock?: number;
    variant_stock?: Record<string, number>;
    is_bite?: boolean;
    is_snack?: boolean;
  };
  adLabel?: string;
  adPriority?: number | null;
};

type QuizExperimentAssignment = {
  id: string;
  name: string;
  variant: 'A' | 'B';
  product_id: number;
  answer_key: DrinkQuizExperimentAnswerKey;
  answer_value: string;
};

const EMPTY_ANSWERS = Object.fromEntries(
  DRINK_QUIZ_QUESTIONS.map(question => [question.key, ''])
) as DrinkQuizAnswers;

const INITIAL_ANSWERS: DrinkQuizAnswers = {
  ...EMPTY_ANSWERS,
  partySize: 'No preference',
  strength: 'No preference',
  adventure: 'No preference',
  tomorrow: 'No preference',
  snack: 'No snack, thanks'
};
const QUESTION_COUNT = DRINK_QUIZ_VISIBLE_QUESTIONS.length;

const CHEF_PROMPTS: Record<string, string> = {
  occasion: 'Sasa! Chef Baraka here. What are we celebrating today?',
  strength: 'Ooh, tell me how bold you want this pour to be.',
  drinkType: 'Pick your team. I promise not to judge.',
  taste: 'Now tempt me. What flavour makes you smile?',
  snack: 'A little something to nibble? I know a guy.',
  budget: 'Last one, then I’ll make you something lovely.'
};

const CHEF_REACTIONS: Record<string, string> = {
  'A night in': 'Cosy night, coming right up. Slippers encouraged.',
  'Date night': 'Ooh, romantic! I’ll make it feel special.',
  'Dinner with friends': 'A proper table deserves a proper pour.',
  'A party': 'Sawa, let’s make this party sparkle!',
  'A celebration': 'Pass me the party hat. This calls for a toast!',
  'No alcohol': 'All the flavour, none of the alcohol. Lovely choice.',
  'Alcohol-free': 'All the flavour, none of the alcohol. Lovely choice.',
  'Light (up to 5% ABV)': 'Light and easy. We love a thoughtful sipper.',
  'Medium (5–15% ABV)': 'A little kick, a lot of character. Got you.',
  'Strong (over 15% ABV)': 'Bold! We’ll find you something to sip slowly.',
  'Beer or cider': 'A crisp classic. You know what you like.',
  'Wine or bubbles': 'A little elegance? Say less.',
  Spirits: 'Something with a little swagger. I’m on it.',
  'Cocktails or mixers': 'Colourful, playful, and a little bit extra. Yes!',
  'Surprise me': 'You trust Chef Baraka? I like you already.',
  'Crisp and fresh': 'Fresh as a Nairobi morning. Beautiful.',
  'Sweet and fruity': 'Sweet tooth spotted! I have just the thing.',
  'Smooth and mellow': 'Smooth operator. I hear you.',
  'Smoky and bold': 'Now that’s a flavour with a story.',
  'No preference': 'Open-minded! That gives me room to play.',
  'Salty bites': 'Crunchy, salty, and gone before the drinks. Classic.',
  'Cheese and savoury': 'A little fancy, a lot delicious.',
  'Something sweet': 'Dessert people are the best people.',
  'Nyama choma style': 'Nyama choma! Sasa, now we’re talking.',
  'No snack, thanks': 'Keeping it simple. I respect that.',
  'Under KSh 3,000': 'Good taste doesn’t need a big budget.',
  'KSh 3,000–6,000': 'A little room to play. I’ll make it count.',
  'Over KSh 6,000': 'Going all out! Let’s find something special.'
};

const ANSWER_EMOJIS: Record<string, string> = {
  'A night in': '🛋️',
  'Date night': '💘',
  'Dinner with friends': '🍽️',
  'A party': '🎉',
  'A celebration': '🎄',
  'No alcohol': '🌿',
  'Alcohol-free': '🌿',
  'Light (up to 5% ABV)': '🍋',
  'Medium (5–15% ABV)': '🍷',
  'Strong (over 15% ABV)': '🔥',
  'Beer or cider': '🍺',
  'Wine or bubbles': '🥂',
  Spirits: '🥃',
  'Cocktails or mixers': '🍹',
  'Surprise me': '🎲',
  'Crisp and fresh': '🍏',
  'Sweet and fruity': '🍓',
  'Smooth and mellow': '🍯',
  'Smoky and bold': '🪵',
  'No preference': '✨',
  'Salty bites': '🥨',
  'Cheese and savoury': '🧀',
  'Something sweet': '🍫',
  'Nyama choma style': '🍖',
  'No snack, thanks': '🙅',
  'Under KSh 3,000': '💸',
  'KSh 3,000–6,000': '💰',
  'Over KSh 6,000': '✨'
};

const STEP_TONES = [
  { dot: 'bg-[#0b8a4a]', selected: 'border-[#ffd84d] ring-[#ffd84d]', icon: 'bg-white/15' },
  { dot: 'bg-[#7b2ff7]', selected: 'border-[#ffd84d] ring-[#ffd84d]', icon: 'bg-white/15' },
  { dot: 'bg-[#ff7a00]', selected: 'border-[#ffd84d] ring-[#ffd84d]', icon: 'bg-white/15' },
  { dot: 'bg-[#007ad9]', selected: 'border-[#ffd84d] ring-[#ffd84d]', icon: 'bg-white/15' },
  { dot: 'bg-[#e6308a]', selected: 'border-[#ffd84d] ring-[#ffd84d]', icon: 'bg-white/15' },
  { dot: 'bg-[#0b8a4a]', selected: 'border-[#ffd84d] ring-[#ffd84d]', icon: 'bg-white/15' }
] as const;

const OPTION_BACKGROUNDS = [
  'bg-[#0b8a4a] shadow-[0_5px_0_#05532c]',
  'bg-[#7b2ff7] shadow-[0_5px_0_#47148f]',
  'bg-[#ff7a00] shadow-[0_5px_0_#a34a00]',
  'bg-[#007ad9] shadow-[0_5px_0_#00457d]',
  'bg-[#e6308a] shadow-[0_5px_0_#8c1150]'
];

function ChefAvatar() {
  return (
    <div className="chef-bob relative grid h-[9.5rem] w-[9.5rem] shrink-0 place-items-center rounded-full bg-transparent">
      <span className="absolute -right-1 -top-1 text-lg" aria-hidden="true">✨</span>
      <svg aria-label="Chef Baraka" className="h-full w-full drop-shadow-[0_12px_16px_rgba(0,0,0,0.45)]" role="img" viewBox="0 0 120 120">
        <path d="M16 116c3-22 20-34 44-34s41 12 44 34" fill="#176b45" />
        <path d="m47 83 13 17 13-17" fill="#fff" />
        <path d="m55 96 5 5 5-5 5 20H50z" fill="#c91f3d" />
        <ellipse cx="60" cy="57" rx="31" ry="34" fill="#925b3e" />
        <path d="M38 61c4-5 10-5 15 0m14 0c4-5 10-5 15 0" fill="none" stroke="#38231a" strokeLinecap="round" strokeWidth="3" />
        <circle cx="47" cy="55" r="2.5" fill="#24150f" />
        <circle cx="73" cy="55" r="2.5" fill="#24150f" />
        <path d="M51 72q9 8 18 0" fill="none" stroke="#542f25" strokeLinecap="round" strokeWidth="3" />
        <path d="M31 33c-8-16 8-24 19-17 1-15 25-16 29 0 15-6 28 8 20 21" fill="#fff" stroke="#e8e4dc" strokeWidth="3" />
        <path d="M25 35q35 10 70 0v12H25z" fill="#c91f3d" />
        <circle cx="60" cy="21" r="4" fill="#f3c957" />
      </svg>
    </div>
  );
}

export default function FindYourPourPage() {
  const { addToCart, removeFromCart, cart } = useCart();
  const router = useRouter();
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [step, setStep] = useState(-1);
  const [answers, setAnswers] = useState<DrinkQuizAnswers>(INITIAL_ANSWERS);
  const [catalogCount, setCatalogCount] = useState(0);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState('');
  const [firstName, setFirstName] = useState('');
  const [email, setEmail] = useState('');
  const [marketingConsent, setMarketingConsent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [recommendations, setRecommendations] = useState<QuizRecommendation[]>([]);
  const [excludedProductIds, setExcludedProductIds] = useState<number[]>([]);
  const [addedProductIds, setAddedProductIds] = useState<number[]>([]);
  const [quizSessionId, setQuizSessionId] = useState('');
  const [experimentAssignment, setExperimentAssignment] = useState<QuizExperimentAssignment | null>(null);
  const [merchandisingAvailable, setMerchandisingAvailable] = useState(true);
  const [emailSent, setEmailSent] = useState(false);
  const [profileSaved, setProfileSaved] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [cartMessage, setCartMessage] = useState('');
  const [addingToCart, setAddingToCart] = useState(false);
  const quizStartedAt = useRef<number | null>(null);
  const questionStartedAt = useRef<number | null>(null);
  const answerTimer = useRef<number | null>(null);

  function trackQuizEvent(eventName: string, properties: Record<string, unknown> = {}) {
    if (!isAllowed('analytics')) return;
    void trackEvent(eventName, properties);
  }

  function getQuizAttribution() {
    const params = new URLSearchParams(window.location.search);
    const stored = (key: string) => {
      try {
        return sessionStorage.getItem(key) || '';
      } catch {
        return '';
      }
    };
    return {
      source: (params.get('utm_source') || stored('ob_attribution_source') || 'Direct').slice(0, 100),
      campaign: (params.get('utm_campaign') || stored('ob_attribution_campaign') || 'Direct').slice(0, 120),
      content: (params.get('utm_content') || stored('ob_content_variant')).slice(0, 120)
    };
  }

  function getCheckoutUrl() {
    const attribution = getQuizAttribution();
    const query = new URLSearchParams({
      utm_source: attribution.source,
      utm_campaign: attribution.campaign,
      utm_content: attribution.content
    });
    return `/checkout?${query.toString()}`;
  }

  const checkCatalog = useCallback(async () => {
    setCatalogLoading(true);
    setCatalogError('');
    try {
      const response = await fetch('/api/drink-quiz', { cache: 'no-store', signal: AbortSignal.timeout(8_000) });
      const result = await response.json() as { products?: Array<{ stock?: number }>; error?: string };
      if (!response.ok) throw new Error(result.error || 'The catalogue could not be checked.');
      setCatalogCount(result.products?.filter(product => Number(product.stock || 0) > 0).length || 0);
    } catch (error) {
      console.error('[DrinkQuiz] Catalog check failed:', error);
      setCatalogError(error instanceof Error ? error.message : 'The catalogue could not be loaded. Please try again.');
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  useEffect(() => {
    void checkCatalog();
  }, [checkCatalog]);

  useEffect(() => {
    if (step >= 0 && step < QUESTION_COUNT) questionStartedAt.current = Date.now();
  }, [step]);

  useEffect(() => () => {
    if (answerTimer.current !== null) window.clearTimeout(answerTimer.current);
  }, []);

  function startQuiz() {
    if (!ageConfirmed || catalogLoading || catalogError) return;
    const newQuizSessionId = crypto.randomUUID();
    quizStartedAt.current = Date.now();
    setQuizSessionId(newQuizSessionId);
    setExperimentAssignment(null);
    setStep(0);
    trackQuizEvent('DRINK_QUIZ_STARTED', { quiz_session_id: newQuizSessionId });
  }

  function chooseAnswer(value: string) {
    const questionIndex = step;
    const question = DRINK_QUIZ_VISIBLE_QUESTIONS[questionIndex];
    if (!question) return;
    const nextAnswers = { ...answers, [question.key]: value };
    setAnswers(previous => ({ ...previous, [question.key]: value }));
    setSubmitError('');
    if (answerTimer.current !== null) window.clearTimeout(answerTimer.current);
    answerTimer.current = window.setTimeout(() => {
      answerTimer.current = null;
      trackQuizEvent('DRINK_QUIZ_QUESTION_ANSWERED', {
        quiz_session_id: quizSessionId,
        question_key: question.key,
        answer_value: value,
        duration_ms: questionStartedAt.current ? Math.max(0, Date.now() - questionStartedAt.current) : null
      });
      if (questionIndex === QUESTION_COUNT - 1) {
        setStep(QUESTION_COUNT);
        void getPicks(undefined, { answers: nextAnswers });
      } else {
        setStep(questionIndex + 1);
      }
    }, 350);
  }

  async function getPicks(
    event?: FormEvent<HTMLFormElement>,
    options: {
      answers?: DrinkQuizAnswers;
      excludedProductIds?: number[];
      sendProfileEmail?: boolean;
      isRefresh?: boolean;
    } = {}
  ) {
    event?.preventDefault();
    setSubmitting(true);
    setSubmitError('');
    setCartMessage('');
    const nextAnswers = options.answers || answers;
    const nextExcludedProductIds = options.excludedProductIds || excludedProductIds;
    try {
      const response = await fetch('/api/drink-quiz', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ageConfirmed,
          answers: nextAnswers,
          excludeProductIds: nextExcludedProductIds,
          ...(quizSessionId ? { quizSessionId } : {}),
          analyticsAllowed: isAllowed('analytics'),
          marketingConsent,
          ...(marketingConsent ? { firstName, email } : {}),
          ...(options.sendProfileEmail === false ? { sendEmail: false } : {}),
          attribution: getQuizAttribution()
        })
      });
      const result = await response.json() as {
        recommendations?: QuizRecommendation[];
        quizSessionId?: string;
        merchandisingAvailable?: boolean;
        experiment?: QuizExperimentAssignment | null;
        profileSaved?: boolean;
        emailSent?: boolean;
        error?: string;
      };
      if (!response.ok) throw new Error(result.error || 'We could not find your picks. Please try again.');
      const picks = result.recommendations || [];
      const currentQuizSessionId = result.quizSessionId || quizSessionId;
      const exposedExperiment = result.experiment
        && picks.some(pick => pick.product.id === result.experiment?.product_id)
        ? result.experiment
        : null;
      setAnswers(nextAnswers);
      setExcludedProductIds(nextExcludedProductIds);
      if (!options.isRefresh || options.sendProfileEmail !== false) setRecommendations(picks);
      setQuizSessionId(currentQuizSessionId);
      setMerchandisingAvailable(result.merchandisingAvailable !== false);
      setExperimentAssignment(exposedExperiment);
      setProfileSaved(result.profileSaved === true);
      setEmailSent(previous => previous || result.emailSent === true);
      setStep(QUESTION_COUNT + 1);
      if (!options.isRefresh) {
        trackQuizEvent('DRINK_QUIZ_COMPLETED', {
          quiz_session_id: currentQuizSessionId,
          recommendation_count: picks.length,
          ...(quizStartedAt.current ? { duration_ms: Math.max(0, Date.now() - quizStartedAt.current) } : {})
        });
      }
      trackQuizEvent('DRINK_QUIZ_RECOMMENDATIONS_SHOWN', {
        quiz_session_id: currentQuizSessionId,
        answers: nextAnswers,
        attribution: getQuizAttribution(),
        ...(exposedExperiment ? { experiment: exposedExperiment } : {}),
        recommendations: picks.map(pick => ({
          product_id: pick.product.id,
          price: pick.price,
          ad_label: pick.adLabel || '',
          ad_priority: pick.adPriority ?? null
        }))
      });
      return picks;
    } catch (error) {
      console.error('[DrinkQuiz] Could not get recommendations:', error);
      setSubmitError(error instanceof Error ? error.message : 'We could not find your picks. Please try again.');
      return null;
    } finally {
      setSubmitting(false);
    }
  }

  function goToCheckout(pick: QuizRecommendation) {
    trackQuizEvent('DRINK_QUIZ_BUY_NOW', {
      quiz_session_id: quizSessionId,
      product_id: pick.product.id,
      price: pick.price,
      answers,
      attribution: getQuizAttribution()
    });
    router.push(getCheckoutUrl());
  }

  async function addRecommendation(pick: QuizRecommendation, checkoutAfterAdd = false) {
    setAddingToCart(true);
    const product = pick.product;
    try {
      const result = await addToCart({
        id: product.id,
        name: product.name,
        price: pick.price,
        base_price: pick.price,
        image: product.image_url || '',
        quantity: 1,
        category: product.category || undefined,
        ...(pick.size ? { size: pick.size } : {}),
        stock: product.stock,
        ...(product.variant_stock ? { variant_stock: product.variant_stock } : {}),
        is_bite: product.is_bite === true,
        is_snack: product.is_snack === true,
        is_available_now: true
      });
      if (!result.ok) {
        setCartMessage(result.error || `${product.name} could not be added.`);
      } else {
        setAddedProductIds(previous => [...new Set([...previous, product.id])]);
        setCartMessage(`${product.name} is in your cart.`);
        trackQuizEvent('DRINK_QUIZ_ADD_TO_CART', {
          quiz_session_id: quizSessionId,
          product_id: product.id,
          price: pick.price,
          ad_label: pick.adLabel || '',
          ...(experimentAssignment && experimentAssignment.product_id === product.id
            ? { experiment: experimentAssignment }
            : {}),
          answers,
          attribution: getQuizAttribution()
        });
        if (checkoutAfterAdd) goToCheckout(pick);
      }
    } catch (error) {
      console.error('[DrinkQuiz] Could not add recommendation to cart:', error);
      setCartMessage(`${product.name} could not be added. Please try again.`);
    } finally {
      setAddingToCart(false);
    }
  }

  async function buyRecommendation(pick: QuizRecommendation) {
    const alreadyInCart = cart.some(item =>
      item.id === pick.product.id && (item.size || '') === (pick.size || '')
    );
    if (alreadyInCart) {
      goToCheckout(pick);
      return;
    }
    await addRecommendation(pick, true);
  }

  function removeRecommendation(pick: QuizRecommendation) {
    const cartItem = cart.find(item => item.id === pick.product.id && (item.size || '') === (pick.size || ''));
    removeFromCart(pick.product.id, cartItem?.cart_key);
    setAddedProductIds(previous => previous.filter(id => id !== pick.product.id));
    setCartMessage(`${pick.product.name} was removed from your cart.`);
    trackQuizEvent('DRINK_QUIZ_REMOVE_FROM_CART', {
      quiz_session_id: quizSessionId,
      product_id: pick.product.id,
      answers,
      attribution: getQuizAttribution()
    });
  }

  async function swapRecommendation(pick: QuizRecommendation) {
    if (submitting) return;
    const excluded = [...new Set([
      ...excludedProductIds,
      pick.product.id
    ])];
    const replacementPicks = await getPicks(undefined, {
      answers,
      excludedProductIds: excluded,
      sendProfileEmail: false,
      isRefresh: true
    });
    if (!replacementPicks) return;
    const replacement = replacementPicks.find(candidate =>
      candidate.kind === pick.kind
      && !recommendations.some(current =>
        current.product.id !== pick.product.id && current.product.id === candidate.product.id
      )
    );
    if (!replacement) {
      setRecommendations(replacementPicks);
      setCartMessage('Chef is out of swaps for that exact combo. Here are the matches still available; try changing the strength or snack.');
      return;
    }
    if (isAddedToCart(pick)) removeRecommendation(pick);
    setRecommendations(replacementPicks);
    trackQuizEvent('DRINK_QUIZ_PRODUCT_SWAPPED', {
      quiz_session_id: quizSessionId,
      product_id: pick.product.id,
      replacement_product_id: replacement.product.id,
      answers,
      attribution: getQuizAttribution()
    });
    setCartMessage(`${replacement.product.name} is your new pick.`);
  }

  async function updatePreference(key: 'strength' | 'snack', value: string) {
    if (submitting || answers[key] === value) return;
    const nextAnswers = { ...answers, [key]: value };
    const nextExcludedProductIds: number[] = [];
    setSubmitError('');
    const picks = await getPicks(undefined, {
      answers: nextAnswers,
      excludedProductIds: nextExcludedProductIds,
      sendProfileEmail: false,
      isRefresh: true
    });
    if (!picks) return;
    setRecommendations(picks);
    setAddedProductIds(previous => previous.filter(id => picks.some(pick => pick.product.id === id)));
    trackQuizEvent(key === 'strength' ? 'DRINK_QUIZ_STRENGTH_CHANGED' : 'DRINK_QUIZ_SNACK_CHANGED', {
      quiz_session_id: quizSessionId,
      [key]: value,
      answers: nextAnswers,
      attribution: getQuizAttribution()
    });
  }

  function restart() {
    if (answerTimer.current !== null) {
      window.clearTimeout(answerTimer.current);
      answerTimer.current = null;
    }
    setAnswers(INITIAL_ANSWERS);
    setFirstName('');
    setEmail('');
    setMarketingConsent(false);
    setRecommendations([]);
    setExcludedProductIds([]);
    setAddedProductIds([]);
    setQuizSessionId('');
    setMerchandisingAvailable(true);
    setProfileSaved(false);
    setEmailSent(false);
    setSubmitError('');
    setCartMessage('');
    setStep(-1);
  }

  const question = step >= 0 && step < QUESTION_COUNT ? DRINK_QUIZ_VISIBLE_QUESTIONS[step] : null;
  const selectedAnswer = question ? answers[question.key] : '';
  const strengthOptions = DRINK_QUIZ_QUESTIONS.find(item => item.key === 'strength')?.options || [];
  const snackOptions = DRINK_QUIZ_QUESTIONS.find(item => item.key === 'snack')?.options || [];
  const chefMessage = question
    ? selectedAnswer
      ? CHEF_REACTIONS[selectedAnswer] || CHEF_PROMPTS[question.key]
      : CHEF_PROMPTS[question.key]
    : step === QUESTION_COUNT + 1
      ? recommendations.length ? 'A little festive magic, made just for you!' : 'Let’s see what I can find in the bar.'
      : 'Tell me what you love, and I’ll find the perfect pour.';
  const stepTone = STEP_TONES[Math.max(0, Math.min(step, STEP_TONES.length - 1))];
  const isAddedToCart = (pick: QuizRecommendation) => addedProductIds.includes(pick.product.id)
    || cart.some(item => item.id === pick.product.id && (item.size || '') === (pick.size || ''));

  return (
    <main className="relative min-h-screen overflow-hidden bg-[radial-gradient(circle_at_50%_0%,#ff3b4e,#b30d2e_45%,#4a0416)] px-4 py-7 text-white sm:py-12">
      <style jsx>{`
        @keyframes find-your-pour-snow {
          to { background-position: 0 180px; }
        }
        @keyframes find-your-pour-chef-bob {
          50% { transform: translateY(-6px) rotate(-3deg); }
        }
        .pour-snow {
          animation: find-your-pour-snow 9s linear infinite;
        }
        .chef-bob {
          animation: find-your-pour-chef-bob 4s ease-in-out infinite;
        }
        @media (prefers-reduced-motion: reduce) {
          .pour-snow, .chef-bob { animation: none; }
        }
      `}</style>
      <div
        aria-hidden="true"
        className="pour-snow pointer-events-none fixed inset-0 opacity-50"
        style={{
          backgroundImage: 'radial-gradient(2px 2px at 20px 30px, #fff, transparent), radial-gradient(2px 2px at 90px 90px, #fff, transparent), radial-gradient(3px 3px at 150px 40px, #fff, transparent)',
          backgroundSize: '180px 180px'
        }}
      />
      <div aria-hidden="true" className="pointer-events-none fixed inset-x-0 top-0 z-10 flex justify-center gap-3 overflow-hidden text-[13px] leading-none tracking-[14px]">
        🔴🟡🟢🔵🟡🔴🟢🟡🔵🔴🟢
      </div>
      <div className="relative mx-auto max-w-[440px]">
        <Link href="/shop" className="inline-flex items-center gap-2 rounded-full border border-white/30 bg-[#4a0416]/40 px-4 py-2 text-sm font-bold text-[#fff3cf] shadow-sm transition hover:border-[#ffd84d] hover:text-white">
          <ArrowLeft size={16} /> Back to the bar menu
        </Link>

        <header className="mb-5 mt-6 text-center">
          <h1 className="font-serif text-3xl font-black text-[#fff3cf] drop-shadow-[0_3px_0_rgba(0,0,0,0.25)] sm:text-4xl">
            Your festive table starts here 🎄
          </h1>
          <p className="mx-auto mt-3 max-w-sm text-sm leading-6 text-white/90">
            Four quick taps. Leave the rest to me.
          </p>
        </header>

        <section className="overflow-hidden rounded-[1.5rem]">
          <div className="flex flex-col items-center gap-2 px-3 pb-2 text-center">
            <ChefAvatar />
            <div className="w-full">
              <div className="relative rounded-2xl border border-[#d9a520] bg-[linear-gradient(#fffdf6,#ffeecb)] px-4 py-3 shadow-[0_6px_0_rgba(0,0,0,0.2)]">
                <p aria-live="polite" className="text-sm font-bold leading-6 text-[#4a0416] sm:text-base">{chefMessage}</p>
              </div>
            </div>
          </div>

          <div className="p-2 sm:p-0">
            {step === -1 && (
              <div className="space-y-4">
                <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-white/20 bg-[#4a0416]/45 p-4 text-sm leading-6 text-white transition hover:border-[#ffd84d]">
                  <input
                    checked={ageConfirmed}
                    className="mt-1 h-4 w-4 accent-[#ffd84d]"
                    onChange={event => setAgeConfirmed(event.target.checked)}
                    type="checkbox"
                  />
                  <span>I confirm that I am 18 or older. Alcoholic products are only recommended to adults.</span>
                </label>
                {catalogError ? (
                  <div className="rounded-2xl border border-[#ffd84d] bg-[#fffdf6] p-4 text-sm text-[#4a0416]" role="alert">
                    <p>{catalogError}</p>
                    <button className="mt-3 font-bold underline" onClick={() => void checkCatalog()} type="button">Retry catalogue connection</button>
                  </div>
                ) : (
                  <p className="text-center text-xs text-white/80" aria-live="polite">
                    {catalogLoading ? 'Checking the live bar menu…' : `${catalogCount} catalogue products checked. Recommendations update with availability.`}
                  </p>
                )}
                <button
                  className="flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl bg-[linear-gradient(#ffe57a,#ffbe1a)] px-6 py-4 font-black text-[#4a0416] shadow-[0_5px_0_#a86b00] transition active:translate-y-1 active:shadow-[0_1px_0_#a86b00] disabled:cursor-not-allowed disabled:opacity-40"
                  disabled={!ageConfirmed || catalogLoading || Boolean(catalogError)}
                  onClick={startQuiz}
                  type="button"
                >
                  {catalogLoading ? <LoaderCircle className="animate-spin" size={18} /> : null}
                  I’m 18 or over. Let’s go <Sparkles size={18} />
                </button>
              </div>
            )}

            {question && (
              <div key={question.key}>
                <div className="mb-7">
                  <div className="mb-3 flex items-center justify-between">
                    <span className="rounded-full bg-[#fff0e8] px-3 py-1.5 text-xs font-black uppercase tracking-wider text-[#9b263c]">
                      Question {step + 1} <span className="text-rose-300">/</span> {QUESTION_COUNT}
                    </span>
                    <span className="text-xs font-bold text-white/85">{QUESTION_COUNT - step - 1} to go ✨</span>
                  </div>
                  <div
                    aria-label={`Question ${step + 1} of ${QUESTION_COUNT}`}
                    aria-valuemax={QUESTION_COUNT}
                    aria-valuemin={0}
                    aria-valuenow={step + 1}
                    className="flex gap-1.5"
                    role="progressbar"
                  >
                    {DRINK_QUIZ_VISIBLE_QUESTIONS.map((item, index) => (
                      <span
                        aria-hidden="true"
                        className={`h-2.5 flex-1 rounded-full transition-all duration-300 ${
                          index <= step ? STEP_TONES[index].dot : 'bg-white/30'
                        } ${index === step ? 'scale-y-125' : ''}`}
                        key={item.key}
                      />
                    ))}
                  </div>
                </div>
                <div className="mb-5 flex items-center gap-2 text-xs font-black uppercase tracking-[0.18em] text-[#fff3cf]">
                  <span className={`h-2.5 w-2.5 rounded-full ${stepTone.dot}`} />
                  Your festive flavour finder
                </div>
                <h2 className="mb-2 font-serif text-2xl font-black leading-tight text-[#fff3cf] sm:text-3xl">{question.title}</h2>
                <p className="mb-5 text-sm text-white/80">Choose the one that feels most like you.</p>
                <div className="grid grid-cols-2 gap-3">
                  {question.options.map((option, index) => {
                    const isSelected = selectedAnswer === option;
                    return (
                      <button
                        aria-pressed={isSelected}
                        className={`group flex min-h-32 flex-col items-center justify-center gap-2 rounded-2xl border-2 px-3 py-3 text-center font-bold text-white transition duration-200 hover:rotate-[-2deg] hover:scale-105 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#ffd84d] ${
                          OPTION_BACKGROUNDS[index % OPTION_BACKGROUNDS.length]
                        } ${
                          isSelected
                            ? `${stepTone.selected} ring-4 scale-95`
                            : 'border-white/40'
                        } ${submitting ? 'pointer-events-none opacity-60' : ''}`}
                        disabled={submitting}
                        key={option}
                        onClick={() => chooseAnswer(option)}
                        type="button"
                      >
                        <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-xl text-4xl transition group-hover:rotate-[-5deg] ${
                          isSelected ? stepTone.icon : ''
                        }`} aria-hidden="true">
                          {ANSWER_EMOJIS[option] || '✨'}
                        </span>
                        <span className="min-w-0 flex-1 leading-snug">{option}</span>
                        {isSelected && <Check className="shrink-0 text-[#ffd84d]" size={19} />}
                      </button>
                    );
                  })}
                </div>
                <div className="mt-7 flex justify-between gap-3">
                  <button
                    className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-white/40 bg-[#4a0416]/35 px-4 font-bold text-white transition hover:border-[#ffd84d] hover:bg-[#4a0416]/70"
                    onClick={() => {
                      if (answerTimer.current !== null) {
                        window.clearTimeout(answerTimer.current);
                        answerTimer.current = null;
                      }
                      setStep(current => current === 0 ? -1 : current - 1);
                    }}
                    type="button"
                  >
                    <ChevronLeft size={18} /> Back
                  </button>
                  <p className="self-center text-xs font-semibold text-white/80">Tap an answer to continue</p>
                </div>
              </div>
            )}

            {step === QUESTION_COUNT && (
              <div className="space-y-5" aria-live="polite">
                <div className="rounded-2xl border border-[#ffd84d] bg-[#4a0416]/55 p-5 sm:p-6">
                  <h2 className="text-2xl font-black text-[#fff3cf] sm:text-3xl">
                    {submitting ? 'Chef is finding your pour…' : 'We could not load your picks yet.'}
                  </h2>
                  {submitting && <p className="mt-2 text-sm text-white/80">Matching your answers to live stock and today’s prices.</p>}
                </div>
                {submitting ? (
                  <div className="space-y-3" aria-label="Loading drink recommendations">
                    {[0, 1, 2].map(item => (
                      <div className="flex animate-pulse gap-4 rounded-2xl border border-[#d9a520] bg-[#fffdf6] p-4" key={item}>
                        <div className="h-20 w-20 shrink-0 rounded-2xl bg-[#ffeecb]" />
                        <div className="flex-1 space-y-3 py-1">
                          <div className="h-4 w-1/3 rounded bg-[#ffeecb]" />
                          <div className="h-5 w-2/3 rounded bg-[#ffeecb]" />
                          <div className="h-4 w-1/2 rounded bg-[#ffeecb]" />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <>
                    {submitError && <p className="rounded-xl border border-[#ffd84d] bg-[#fffdf6] p-3 text-sm text-[#4a0416]" role="alert">{submitError}</p>}
                    <div className="flex justify-between gap-3">
                      <button className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-white/40 px-4 font-bold text-white hover:bg-white/10" onClick={() => setStep(QUESTION_COUNT - 1)} type="button">
                        <ChevronLeft size={18} /> Back
                      </button>
                      <button className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-[linear-gradient(#ffe57a,#ffbe1a)] px-6 font-black text-[#4a0416] shadow-[0_4px_0_#a86b00]" onClick={() => void getPicks()} type="button">
                        Try again <ArrowRight size={18} />
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

            {step === QUESTION_COUNT + 1 && (
              <div>
                <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-[1.5rem] border border-[#d9a520] bg-[linear-gradient(135deg,#fffdf8,#ffeecb)] p-5 text-[#4a0416] shadow-[0_14px_30px_rgba(0,0,0,0.3)] sm:p-6">
                  <div>
                    <p className="text-xs font-black uppercase tracking-[0.2em] text-[#b30d2e]">🎉 Your table is ready</p>
                    <h2 className="mt-2 font-serif text-2xl font-black sm:text-3xl">Chef picked these for you.</h2>
                    <p className="mt-2 text-sm text-[#4a0416]/80">{recommendations.length ? 'Made for your mood and checked against the live menu.' : 'Let’s see what is available for your taste today.'}</p>
                  </div>
                  <button className="inline-flex min-h-10 items-center gap-2 rounded-full border border-[#4a0416]/20 bg-white/50 px-4 text-sm font-bold text-[#4a0416] transition hover:bg-white" onClick={restart} type="button">
                    <RotateCcw size={15} /> Start over
                  </button>
                </div>
                {profileSaved && (
                  <p className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
                    {emailSent
                      ? 'Your opted-in taste profile is saved, and your picks are on their way by email.'
                      : recommendations.length
                        ? 'Your opted-in taste profile is saved. Email delivery is not available right now, but your picks are here.'
                        : 'Your opted-in taste profile is saved. We could not find a matching in-stock item today; try again later.'}
                  </p>
                )}
                {!merchandisingAvailable && (
                  <p className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                    These are automatic matches. Curated product placement is not configured yet.
                  </p>
                )}
                {!profileSaved && (
                  <p className="mb-4 rounded-xl border border-white/20 bg-[#4a0416]/45 p-3 text-sm text-white/90">
                    Your answers were used to make these picks and were not saved or emailed.
                  </p>
                )}
                {recommendations.length ? (
                  <>
                    <div className="grid gap-4">
                      {recommendations.map((pick, index) => (
                        <article className="flex gap-4 rounded-2xl border border-[#d9a520] bg-[linear-gradient(135deg,#fffdf8,#ffeecb)] p-4 text-[#4a0416] shadow-[0_14px_30px_rgba(0,0,0,0.35)] transition hover:-translate-y-0.5 sm:p-5" key={`${pick.product.id}-${pick.size || 'default'}-${index}`}>
                          <div className="grid h-20 w-20 shrink-0 place-items-center overflow-hidden rounded-2xl bg-[#ffe7a3] text-3xl">
                            {pick.product.image_url
                              // eslint-disable-next-line @next/next/no-img-element
                              ? <img alt="" className="h-full w-full object-cover" src={pick.product.image_url} />
                              : pick.kind === 'snack' ? '🍽️' : '🥃'}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className={`rounded-full px-2.5 py-1 text-[10px] font-black uppercase tracking-wider ${
                                pick.kind === 'snack' ? 'bg-[#0b8a4a] text-white' : 'bg-[#b30d2e] text-white'
                              }`}>
                                {pick.kind === 'snack' ? 'Something to snack on' : `Pick ${index + 1}`}
                              </span>
                              {pick.size && <span className="text-xs text-[#4a0416]/70">{pick.size}</span>}
                            </div>
                            <h3 className="mt-2 text-lg font-black text-[#4a0416]">{pick.product.name}</h3>
                            <p className="mt-1 text-sm text-[#4a0416]/80">{pick.reason}</p>
                            {pick.product.description && <p className="mt-1 line-clamp-2 text-xs text-[#4a0416]/70">{pick.product.description}</p>}
                            <p className="mt-2 font-black text-[#d7143a]">KSh {Math.round(pick.price).toLocaleString('en-KE')}</p>
                            <div className="mt-3 flex flex-wrap gap-2">
                              <button
                                className={`inline-flex min-h-10 items-center gap-2 rounded-xl border px-3 py-2 text-sm font-black transition disabled:opacity-50 ${
                                  isAddedToCart(pick) ? 'border-[#0b8a4a] bg-[#0b8a4a] text-white hover:bg-[#05532c]' : 'border-[#0b8a4a] bg-white/70 text-[#05532c] hover:bg-white'
                                }`}
                                disabled={addingToCart || submitting}
                                onClick={() => isAddedToCart(pick) ? removeRecommendation(pick) : void addRecommendation(pick)}
                                type="button"
                              >
                                {addingToCart ? <LoaderCircle className="animate-spin" size={15} /> : <ShoppingBag size={15} />}
                                {isAddedToCart(pick) ? 'Remove from cart' : 'Add to cart'}
                              </button>
                              <button
                                className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-[linear-gradient(#ffe57a,#ffbe1a)] px-3 py-2 text-sm font-black text-[#4a0416] shadow-[0_3px_0_#a86b00] transition active:translate-y-0.5 disabled:opacity-50"
                                disabled={addingToCart || submitting}
                                onClick={() => void buyRecommendation(pick)}
                                type="button"
                              >
                                <ArrowRight size={15} /> Buy now
                              </button>
                              <button
                                className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-[#d9a520] bg-white/80 px-3 py-2 text-sm font-bold text-[#4a0416] transition hover:bg-white disabled:opacity-50"
                                disabled={submitting || addingToCart}
                                onClick={() => void swapRecommendation(pick)}
                                type="button"
                              >
                                <RotateCcw size={15} /> Swap this pick
                              </button>
                            </div>
                          </div>
                        </article>
                      ))}
                    </div>
                    <div className="mt-6 flex flex-col gap-3 sm:flex-row">
                      <Link className="inline-flex min-h-[3.25rem] items-center justify-center gap-2 rounded-xl bg-[linear-gradient(#ffe57a,#ffbe1a)] px-5 py-4 font-bold text-[#4a0416] shadow-[0_4px_0_#a86b00]" href="/shop">
                        Explore all drinks
                      </Link>
                    </div>
                    {cartMessage && <p className="mt-3 text-sm text-white" role="status">{cartMessage} {cartMessage.includes('in your cart') && <Link className="font-bold underline" href="/cart">View cart</Link>}</p>}
                  </>
                ) : (
                  <div className="rounded-2xl border border-[#d9a520] bg-[linear-gradient(135deg,#fffdf8,#ffeecb)] p-5 text-[#4a0416]">
                    <p className="font-black">No in-stock picks match all those choices just now.</p>
                    <p className="mt-2 text-sm leading-6 text-[#4a0416]/80">Try a different drink style or budget, or browse the full menu for the latest availability.</p>
                    <Link className="mt-4 inline-flex items-center gap-2 font-black underline" href="/shop">Browse the live bar menu <ArrowRight size={16} /></Link>
                  </div>
                )}
                <section aria-label="Refine your recommendations" className="mt-6 rounded-2xl border border-white/25 bg-[#4a0416]/50 p-4 sm:p-5">
                  <h3 className="font-black text-[#fff3cf]">Make it more your style</h3>
                  <p className="mt-1 text-sm text-white/85">Change your strength or snack choice and Chef will refresh the live matches.</p>
                  <div className="mt-4">
                    <p className="text-xs font-black uppercase tracking-wide text-[#fff3cf]">Drink strength</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {strengthOptions.map(option => (
                        <button
                          aria-pressed={answers.strength === option}
                          className={`min-h-10 rounded-full border px-3 py-2 text-sm font-bold transition disabled:opacity-50 ${
                            answers.strength === option ? 'border-[#ffd84d] bg-[#ffbe1a] text-[#4a0416]' : 'border-white/35 bg-white/10 text-white hover:bg-white/20'
                          }`}
                          disabled={submitting}
                          key={option}
                          onClick={() => void updatePreference('strength', option)}
                          type="button"
                        >
                          {ANSWER_EMOJIS[option] || ''} {option}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="mt-4">
                    <p className="text-xs font-black uppercase tracking-wide text-[#fff3cf]">Something to snack on?</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {snackOptions.map(option => (
                        <button
                          aria-pressed={answers.snack === option}
                          className={`min-h-10 rounded-full border px-3 py-2 text-sm font-bold transition disabled:opacity-50 ${
                            answers.snack === option ? 'border-[#ffd84d] bg-[#0b8a4a] text-white' : 'border-white/35 bg-white/10 text-white hover:bg-white/20'
                          }`}
                          disabled={submitting}
                          key={option}
                          onClick={() => void updatePreference('snack', option)}
                          type="button"
                        >
                          {ANSWER_EMOJIS[option] || ''} {option}
                        </button>
                      ))}
                    </div>
                  </div>
                  {submitting && <p className="mt-3 inline-flex items-center gap-2 text-sm font-semibold text-white" role="status"><LoaderCircle className="animate-spin" size={16} /> Refreshing live picks…</p>}
                </section>
                {!profileSaved && (
                  <section aria-labelledby="quiz-profile-title" className="mt-6 rounded-2xl border border-[#d9a520] bg-[linear-gradient(135deg,#fffdf8,#ffeecb)] p-4 text-[#4a0416] shadow-[0_14px_30px_rgba(0,0,0,0.3)] sm:p-5">
                    <h3 className="text-lg font-black text-[#4a0416]" id="quiz-profile-title">Email me these picks</h3>
                    <p className="mt-1 text-sm leading-6 text-[#4a0416]/80">
                      Your recommendations are ready without signing up. Opt in with your name and Gmail or another email to save your taste profile and receive picks and occasional offers. Reusing the same email refreshes your profile with your latest answers and recommendations. You can unsubscribe at any time.
                    </p>
                    <label className="mt-4 flex cursor-pointer items-start gap-3 text-sm leading-6 text-[#4a0416]">
                      <input
                        checked={marketingConsent}
                        className="mt-1 h-4 w-4 accent-[#b30d2e]"
                        onChange={event => setMarketingConsent(event.target.checked)}
                        type="checkbox"
                      />
                      <span>I agree to save my quiz answers as a taste profile and receive personalized product recommendations and occasional promotional emails from Online Bar.</span>
                    </label>
                    {marketingConsent && (
                      <form className="mt-4 space-y-4" onSubmit={event => void getPicks(event, { isRefresh: true })}>
                        <div className="grid gap-4 sm:grid-cols-2">
                          <label className="text-sm font-bold">
                            First name
                            <input
                              autoComplete="given-name"
                              className="mt-2 min-h-12 w-full rounded-xl border border-[#d9a520] bg-white px-4 font-normal outline-none focus:border-[#b30d2e] focus:ring-2 focus:ring-[#ffd84d]"
                              maxLength={80}
                              onChange={event => setFirstName(event.target.value)}
                              required
                              value={firstName}
                            />
                          </label>
                          <label className="text-sm font-bold">
                            Gmail or email address
                            <input
                              autoComplete="email"
                              className="mt-2 min-h-12 w-full rounded-xl border border-[#d9a520] bg-white px-4 font-normal outline-none focus:border-[#b30d2e] focus:ring-2 focus:ring-[#ffd84d]"
                              onChange={event => setEmail(event.target.value)}
                              required
                              type="email"
                              value={email}
                            />
                          </label>
                        </div>
                        {submitError && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800" role="alert">{submitError}</p>}
                        <button
                          className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[linear-gradient(#ffe57a,#ffbe1a)] px-5 font-black text-[#4a0416] shadow-[0_4px_0_#a86b00] transition disabled:opacity-50"
                          disabled={submitting}
                          type="submit"
                        >
                          {submitting ? 'Saving your profile…' : 'Save profile and email picks'}
                        </button>
                      </form>
                    )}
                  </section>
                )}
                <p className="mt-6 text-center text-xs leading-5 text-white/80">
                  Drink responsibly. Alcohol is for adults 18+. Product availability and prices can change before checkout.
                </p>
              </div>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
