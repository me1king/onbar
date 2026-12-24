'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, Check, ChevronLeft, LoaderCircle, RotateCcw, ShoppingBag, Sparkles } from 'lucide-react';
import { useCart } from '@/context/CartContext';
import { trackEvent } from '@/lib/analyticsSdk';
import {
  DRINK_QUIZ_QUESTIONS,
  type DrinkQuizAnswers,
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
};

const EMPTY_ANSWERS = Object.fromEntries(
  DRINK_QUIZ_QUESTIONS.map(question => [question.key, ''])
) as DrinkQuizAnswers;

const BARTENDER_LINES = [
  'First, let’s get the vibe right.',
  'Nice. Who’s joining the good times?',
  'Got it. I’ll keep the strength in mind.',
  'Now we’re getting to your kind of pour.',
  'A little adventure can be a good thing.',
  'I’m getting a feel for your flavour.',
  'Tomorrow-you says thanks for checking.',
  'A good snack makes a good pour even better.',
  'Last one: what’s the budget looking like?'
];

export default function FindYourPourPage() {
  const { addToCart } = useCart();
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [step, setStep] = useState(-1);
  const [answers, setAnswers] = useState<DrinkQuizAnswers>(EMPTY_ANSWERS);
  const [catalogCount, setCatalogCount] = useState(0);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState('');
  const [firstName, setFirstName] = useState('');
  const [email, setEmail] = useState('');
  const [marketingConsent, setMarketingConsent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [recommendations, setRecommendations] = useState<QuizRecommendation[]>([]);
  const [emailSent, setEmailSent] = useState(false);
  const [profileSaved, setProfileSaved] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [cartMessage, setCartMessage] = useState('');
  const [addingToCart, setAddingToCart] = useState(false);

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

  function startQuiz() {
    if (!ageConfirmed || catalogLoading || catalogError) return;
    setStep(0);
    void trackEvent('DRINK_QUIZ_STARTED');
  }

  function chooseAnswer(value: string) {
    const question = DRINK_QUIZ_QUESTIONS[step];
    if (!question) return;
    setAnswers(previous => ({ ...previous, [question.key]: value }));
    setSubmitError('');
  }

  async function getPicks(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setSubmitError('');
    setCartMessage('');
    try {
      const response = await fetch('/api/drink-quiz', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ageConfirmed,
          answers,
          marketingConsent,
          ...(marketingConsent ? { firstName, email } : {})
        })
      });
      const result = await response.json() as {
        recommendations?: QuizRecommendation[];
        profileSaved?: boolean;
        emailSent?: boolean;
        error?: string;
      };
      if (!response.ok) throw new Error(result.error || 'We could not find your picks. Please try again.');
      setRecommendations(result.recommendations || []);
      setProfileSaved(result.profileSaved === true);
      setEmailSent(result.emailSent === true);
      setStep(DRINK_QUIZ_QUESTIONS.length + 1);
      void trackEvent('DRINK_QUIZ_COMPLETED', { recommendation_count: result.recommendations?.length || 0 });
    } catch (error) {
      console.error('[DrinkQuiz] Could not get recommendations:', error);
      setSubmitError(error instanceof Error ? error.message : 'We could not find your picks. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  async function addRecommendations() {
    setAddingToCart(true);
    const failures: string[] = [];
    for (const pick of recommendations) {
      const product = pick.product;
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
      if (!result.ok) failures.push(result.error || `${product.name} could not be added.`);
    }
    if (failures.length) setCartMessage(failures.join(' '));
    else setCartMessage('Your available picks are in your cart.');
    setAddingToCart(false);
  }

  function restart() {
    setAnswers(EMPTY_ANSWERS);
    setFirstName('');
    setEmail('');
    setMarketingConsent(false);
    setRecommendations([]);
    setProfileSaved(false);
    setEmailSent(false);
    setSubmitError('');
    setCartMessage('');
    setStep(-1);
  }

  const question = step >= 0 && step < DRINK_QUIZ_QUESTIONS.length ? DRINK_QUIZ_QUESTIONS[step] : null;
  const selectedAnswer = question ? answers[question.key] : '';

  return (
    <main className="min-h-screen bg-[#fffaf2] px-4 py-10 text-stone-900 sm:py-16">
      <div className="mx-auto max-w-3xl">
        <Link href="/shop" className="inline-flex items-center gap-2 text-sm font-bold text-stone-600 hover:text-stone-950">
          <ArrowLeft size={16} /> Back to the bar menu
        </Link>

        <header className="mb-8 mt-8 text-center sm:mb-10">
          <p className="text-xs font-black uppercase tracking-[0.3em] text-amber-700">Online Bar · Drink finder</p>
          <h1 className="mt-3 text-4xl font-black tracking-tight sm:text-6xl">Find your pour.</h1>
          <p className="mx-auto mt-4 max-w-xl text-base leading-7 text-stone-600 sm:text-lg">
            Tell Baraka what you’re in the mood for. Get real recommendations from what’s in stock right now.
          </p>
        </header>

        <section className="overflow-hidden rounded-[2rem] border border-amber-100 bg-white shadow-xl shadow-amber-950/5">
          <div className="flex items-start gap-4 border-b border-amber-100 bg-amber-50/70 p-5 sm:p-7">
            <div className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-amber-300 text-3xl" aria-hidden="true">🍸</div>
            <div>
              <p className="font-black">Baraka, your virtual bartender</p>
              <p className="mt-1 text-sm leading-6 text-stone-600">
                {question ? BARTENDER_LINES[step] : step === DRINK_QUIZ_QUESTIONS.length + 1
                  ? 'Here are your picks from the live catalogue.'
                  : 'A few quick questions, then I’ll match your mood to the real bar menu.'}
              </p>
            </div>
          </div>

          <div className="p-5 sm:p-8">
            {step === -1 && (
              <div className="space-y-6">
                <div className="rounded-2xl border border-amber-100 bg-[#fffaf2] p-5">
                  <h2 className="text-xl font-black">A good night starts with a good choice.</h2>
                  <p className="mt-2 text-sm leading-6 text-stone-600">
                    We’ll use your answers to match available drinks and snacks. Prices and stock are checked against the live catalogue when we make your picks.
                  </p>
                </div>
                <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-stone-200 p-4 text-sm leading-6">
                  <input
                    checked={ageConfirmed}
                    className="mt-1 h-4 w-4 accent-amber-500"
                    onChange={event => setAgeConfirmed(event.target.checked)}
                    type="checkbox"
                  />
                  <span>I confirm that I am 18 or older. Alcoholic products are only recommended to adults.</span>
                </label>
                {catalogError ? (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800" role="alert">
                    <p>{catalogError}</p>
                    <button className="mt-3 font-bold underline" onClick={() => void checkCatalog()} type="button">Retry catalogue connection</button>
                  </div>
                ) : (
                  <p className="text-xs text-stone-500">
                    {catalogLoading ? 'Checking the live bar menu…' : `${catalogCount} catalogue products checked. Recommendations update with availability.`}
                  </p>
                )}
                <button
                  className="flex min-h-14 w-full items-center justify-center gap-2 rounded-xl bg-stone-950 px-6 py-4 font-black text-white transition hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-40"
                  disabled={!ageConfirmed || catalogLoading || Boolean(catalogError)}
                  onClick={startQuiz}
                  type="button"
                >
                  {catalogLoading ? <LoaderCircle className="animate-spin" size={18} /> : null}
                  Let’s find your pour <ArrowRight size={18} />
                </button>
              </div>
            )}

            {question && (
              <div>
                <div className="mb-7">
                  <div className="mb-2 flex items-center justify-between text-xs font-bold uppercase tracking-wider text-stone-500">
                    <span>Question {step + 1} of {DRINK_QUIZ_QUESTIONS.length}</span>
                    <span>{Math.round(((step + 1) / DRINK_QUIZ_QUESTIONS.length) * 100)}%</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-stone-100">
                    <div className="h-full rounded-full bg-amber-400 transition-all" style={{ width: `${((step + 1) / DRINK_QUIZ_QUESTIONS.length) * 100}%` }} />
                  </div>
                </div>
                <h2 className="mb-5 text-2xl font-black sm:text-3xl">{question.title}</h2>
                <div className="grid gap-3 sm:grid-cols-2">
                  {question.options.map(option => (
                    <button
                      aria-pressed={selectedAnswer === option}
                      className={`flex min-h-14 items-center justify-between rounded-xl border px-4 py-3 text-left font-semibold transition ${
                        selectedAnswer === option
                          ? 'border-amber-500 bg-amber-50 text-stone-950 ring-2 ring-amber-200'
                          : 'border-stone-200 bg-white hover:border-amber-300 hover:bg-amber-50/50'
                      }`}
                      key={option}
                      onClick={() => chooseAnswer(option)}
                      type="button"
                    >
                      {option}
                      {selectedAnswer === option ? <Check className="text-amber-700" size={18} /> : null}
                    </button>
                  ))}
                </div>
                <div className="mt-8 flex justify-between gap-3">
                  <button
                    className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-stone-200 px-4 font-bold text-stone-700 hover:bg-stone-50"
                    onClick={() => setStep(current => Math.max(0, current - 1))}
                    type="button"
                  >
                    <ChevronLeft size={18} /> Back
                  </button>
                  <button
                    className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-stone-950 px-6 font-black text-white hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-40"
                    disabled={!selectedAnswer}
                    onClick={() => setStep(current => current + 1)}
                    type="button"
                  >
                    {step === DRINK_QUIZ_QUESTIONS.length - 1 ? 'One last step' : 'Next'} <ArrowRight size={18} />
                  </button>
                </div>
              </div>
            )}

            {step === DRINK_QUIZ_QUESTIONS.length && (
              <form className="space-y-5" onSubmit={getPicks}>
                <div>
                  <p className="text-xs font-black uppercase tracking-[0.2em] text-amber-700">Your taste profile</p>
                  <h2 className="mt-2 text-2xl font-black sm:text-3xl">Ready to reveal your picks?</h2>
                  <p className="mt-2 text-sm leading-6 text-stone-600">
                    See your recommendations here without sharing your email. If you opt in, we’ll save your taste profile and email you these picks plus occasional Online Bar offers.
                  </p>
                </div>
                <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-amber-200 bg-amber-50/60 p-4 text-sm leading-6">
                  <input
                    checked={marketingConsent}
                    className="mt-1 h-4 w-4 accent-amber-500"
                    onChange={event => setMarketingConsent(event.target.checked)}
                    type="checkbox"
                  />
                  <span>I agree to receive these picks and occasional promotional emails from Online Bar. I can unsubscribe at any time.</span>
                </label>
                {marketingConsent && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <label className="text-sm font-bold">
                      First name
                      <input
                        autoComplete="given-name"
                        className="mt-2 min-h-12 w-full rounded-xl border border-stone-200 px-4 font-normal outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-100"
                        maxLength={80}
                        onChange={event => setFirstName(event.target.value)}
                        required
                        value={firstName}
                      />
                    </label>
                    <label className="text-sm font-bold">
                      Email address
                      <input
                        autoComplete="email"
                        className="mt-2 min-h-12 w-full rounded-xl border border-stone-200 px-4 font-normal outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-100"
                        onChange={event => setEmail(event.target.value)}
                        required
                        type="email"
                        value={email}
                      />
                    </label>
                  </div>
                )}
                {submitError && <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800" role="alert">{submitError}</p>}
                <div className="flex justify-between gap-3 pt-2">
                  <button className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-stone-200 px-4 font-bold text-stone-700 hover:bg-stone-50" onClick={() => setStep(DRINK_QUIZ_QUESTIONS.length - 1)} type="button">
                    <ChevronLeft size={18} /> Back
                  </button>
                  <button className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-stone-950 px-6 font-black text-white hover:bg-stone-800 disabled:opacity-50" disabled={submitting} type="submit">
                    {submitting ? <LoaderCircle className="animate-spin" size={18} /> : <Sparkles size={18} />}
                    {submitting ? 'Matching live stock…' : 'Show my picks'}
                  </button>
                </div>
              </form>
            )}

            {step === DRINK_QUIZ_QUESTIONS.length + 1 && (
              <div>
                <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-black uppercase tracking-[0.2em] text-amber-700">Your taste profile</p>
                    <h2 className="mt-2 text-2xl font-black sm:text-3xl">Your pour, your way.</h2>
                  </div>
                  <button className="inline-flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm font-bold text-stone-600 hover:bg-stone-100" onClick={restart} type="button">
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
                {!profileSaved && (
                  <p className="mb-4 rounded-xl border border-stone-200 bg-stone-50 p-3 text-sm text-stone-700">
                    Your answers were used to make these picks and were not saved or emailed.
                  </p>
                )}
                {recommendations.length ? (
                  <>
                    <div className="grid gap-4">
                      {recommendations.map((pick, index) => (
                        <article className="flex gap-4 rounded-2xl border border-stone-200 p-4 sm:p-5" key={`${pick.product.id}-${pick.size || 'default'}-${index}`}>
                          <div className="grid h-20 w-20 shrink-0 place-items-center overflow-hidden rounded-xl bg-amber-50 text-3xl">
                            {pick.product.image_url
                              // eslint-disable-next-line @next/next/no-img-element
                              ? <img alt="" className="h-full w-full object-cover" src={pick.product.image_url} />
                              : pick.kind === 'snack' ? '🍽️' : '🥃'}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="rounded-full bg-amber-100 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-amber-900">
                                {pick.kind === 'snack' ? 'Something to snack on' : `Pick ${index + 1}`}
                              </span>
                              {pick.size && <span className="text-xs text-stone-500">{pick.size}</span>}
                            </div>
                            <h3 className="mt-2 text-lg font-black">{pick.product.name}</h3>
                            <p className="mt-1 text-sm text-stone-600">{pick.reason}</p>
                            {pick.product.description && <p className="mt-1 line-clamp-2 text-xs text-stone-500">{pick.product.description}</p>}
                            <p className="mt-2 font-black">KSh {Math.round(pick.price).toLocaleString('en-KE')}</p>
                          </div>
                        </article>
                      ))}
                    </div>
                    <div className="mt-6 flex flex-col gap-3 sm:flex-row">
                      <button className="inline-flex min-h-[3.25rem] flex-1 items-center justify-center gap-2 rounded-xl bg-amber-400 px-5 py-4 font-black text-stone-950 hover:bg-amber-300 disabled:opacity-50" disabled={addingToCart} onClick={() => void addRecommendations()} type="button">
                        {addingToCart ? <LoaderCircle className="animate-spin" size={18} /> : <ShoppingBag size={18} />}
                        {addingToCart ? 'Adding your picks…' : 'Add available picks to cart'}
                      </button>
                      <Link className="inline-flex min-h-[3.25rem] items-center justify-center gap-2 rounded-xl border border-stone-200 px-5 py-4 font-bold text-stone-800 hover:bg-stone-50" href="/shop">
                        Explore all drinks
                      </Link>
                    </div>
                    {cartMessage && <p className="mt-3 text-sm text-stone-700" role="status">{cartMessage} {cartMessage.includes('in your cart') && <Link className="font-bold underline" href="/cart">View cart</Link>}</p>}
                  </>
                ) : (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
                    <p className="font-black">No in-stock picks match all those choices just now.</p>
                    <p className="mt-2 text-sm leading-6 text-stone-700">Try a different drink style or budget, or browse the full menu for the latest availability.</p>
                    <Link className="mt-4 inline-flex items-center gap-2 font-black underline" href="/shop">Browse the live bar menu <ArrowRight size={16} /></Link>
                  </div>
                )}
                <p className="mt-6 text-xs leading-5 text-stone-500">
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
