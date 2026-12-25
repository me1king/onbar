export const DRINK_QUIZ_QUESTIONS = [
  {
    key: 'occasion',
    title: 'Sasa! What are we celebrating?',
    options: ['A night in', 'Date night', 'Dinner with friends', 'A party', 'A celebration']
  },
  {
    key: 'partySize',
    title: 'How many people are joining?',
    options: ['Just me', 'Two of us', '3–5 people', '6–10 people', 'More than 10', 'No preference']
  },
  {
    key: 'strength',
    title: 'Be honest… how brave is your glass?',
    options: ['No alcohol', 'Light (up to 5% ABV)', 'Medium (5–15% ABV)', 'Strong (over 15% ABV)', 'No preference']
  },
  {
    key: 'drinkType',
    title: 'Pick a team. No sitting on the fence!',
    options: ['Beer or cider', 'Wine or bubbles', 'Spirits', 'Cocktails or mixers', 'Alcohol-free', 'Surprise me']
  },
  {
    key: 'adventure',
    title: 'Want to try something new?',
    options: ['Keep it familiar', 'A little adventure', 'Surprise me', 'No preference']
  },
  {
    key: 'taste',
    title: 'Now tempt me. Which flavour wins?',
    options: ['Crisp and fresh', 'Sweet and fruity', 'Smooth and mellow', 'Smoky and bold', 'No preference']
  },
  {
    key: 'tomorrow',
    title: 'Early start tomorrow?',
    options: ['Yes, keep it light', 'No, I have time to unwind', 'No preference']
  },
  {
    key: 'snack',
    title: 'What’s disappearing first from the table?',
    options: ['Salty bites', 'Cheese and savoury', 'Something sweet', 'Nyama choma style', 'No snack, thanks']
  },
  {
    key: 'budget',
    title: 'Last one. What’s the budget looking like?',
    options: ['Under KSh 3,000', 'KSh 3,000–6,000', 'Over KSh 6,000']
  }
] as const;

const HIDDEN_QUESTION_KEYS = new Set(['partySize', 'strength', 'adventure', 'tomorrow', 'snack']);
export const DRINK_QUIZ_VISIBLE_QUESTIONS = DRINK_QUIZ_QUESTIONS.filter(
  question => !HIDDEN_QUESTION_KEYS.has(question.key)
);

export type DrinkQuizQuestionKey = typeof DRINK_QUIZ_QUESTIONS[number]['key'];
export type DrinkQuizAnswers = Record<DrinkQuizQuestionKey, string>;

export interface DrinkQuizProduct {
  id: number;
  name: string;
  price: number;
  image_url?: string | null;
  description?: string | null;
  short_description?: string | null;
  category?: string | null;
  sub_category?: string | null;
  brand?: string | null;
  stock?: number | null;
  sizes?: string[] | null;
  size_label?: string | null;
  variant_prices?: Record<string, number | string> | null;
  variant_stock?: Record<string, number> | null;
  beverage_specs?: Record<string, unknown> | null;
  sensory_metrics?: Record<string, unknown> | null;
  is_bite?: boolean | null;
  is_snack?: boolean | null;
  is_souvenir?: boolean | null;
  status?: string | null;
  hide_product?: boolean | null;
  is_available_now?: boolean | null;
}

export interface DrinkQuizPick {
  product: DrinkQuizProduct;
  size?: string;
  price: number;
  reason: string;
  kind: 'drink' | 'snack';
  adLabel?: string;
  adPriority?: number;
}

export const DRINK_QUIZ_RULE_ANSWER_KEYS = [
  'occasion', 'drinkType', 'strength', 'taste', 'budget', 'snack'
] as const;
export type DrinkQuizRuleAnswerKey = typeof DRINK_QUIZ_RULE_ANSWER_KEYS[number];
export const DRINK_QUIZ_EXPERIMENT_ANSWER_KEYS = DRINK_QUIZ_RULE_ANSWER_KEYS;
export type DrinkQuizExperimentAnswerKey = typeof DRINK_QUIZ_EXPERIMENT_ANSWER_KEYS[number];

export interface DrinkQuizProductRule {
  product_id: number;
  answer_key: DrinkQuizRuleAnswerKey;
  answer_value: string;
  priority: number;
  ad_label?: string | null;
}

const categoryPatterns: Record<string, RegExp> = {
  'Beer or cider': /\b(beer|lager|stout|ale|pilsner|cider)\b/i,
  'Wine or bubbles': /\b(wine|prosecco|champagne|sparkling)\b/i,
  Spirits: /\b(gin|vodka|whisk?y|rum|tequila|brandy|cognac|spirit)\b/i,
  'Cocktails or mixers': /\b(cocktail|mixer|tonic|soda|juice|mocktail)\b/i
};

const nonAlcoholicPattern = /\b(non[- ]?alcoholic|alcohol[- ]free|mocktail|juice|water|soda|soft drink|cola|coke|fanta|sprite|lemonade|mixer|energy drink|energy|predator|red bull|monster)\b/i;
const explicitZeroAlcoholPattern = /\b(non[- ]?alcoholic|alcohol[- ]free|zero[- ]proof|0(?:\.0)?%?\s*(?:abv|alcohol)?)\b/i;
const alcoholProductPattern = /\b(beer|lager|stout|ale|cider|wine|prosecco|champagne|gin|vodka|whisk?y|rum|tequila|brandy|cognac|liqueur|spirit)\b/i;
const snackPattern = /\b(snack|bite|munch|chips|crisps|nuts|cheese|chocolate|candy|dessert|nyama|grill|food|fries|burger|pizza|wing)\b/i;

function productText(product: DrinkQuizProduct) {
  return [
    product.name, product.category, product.sub_category, product.brand,
    product.description, product.short_description
  ].filter(Boolean).join(' ');
}

type SnackDescriptor = Pick<DrinkQuizProduct, 'name' | 'category' | 'sub_category' | 'is_bite' | 'is_snack'>;

function isSnack(product: SnackDescriptor) {
  return product.is_bite === true
    || product.is_snack === true
    || snackPattern.test(`${product.name} ${product.category || ''} ${product.sub_category || ''}`);
}

export function isDrinkQuizSnackProduct(product: SnackDescriptor) {
  return isSnack(product);
}

function productAbv(product: DrinkQuizProduct) {
  const specs = product.beverage_specs || {};
  const specValue = specs.abv ?? specs.alcohol_by_volume ?? specs.alcohol_percentage;
  const specMatch = String(specValue ?? '').match(/^\s*(\d+(?:\.\d+)?)/);
  if (specMatch && Number.isFinite(Number(specMatch[1]))) return Number(specMatch[1]);
  const textMatch = productText(product).match(/\b(\d+(?:\.\d+)?)\s*%\s*(?:abv|alcohol)?/i);
  return textMatch ? Number(textMatch[1]) : null;
}

export function isClearlyNonAlcoholicProduct(product: DrinkQuizProduct) {
  const text = productText(product);
  const abv = productAbv(product);
  if (abv === 0) return true;
  if (abv !== null) return false;
  if (explicitZeroAlcoholPattern.test(text)) return true;
  return nonAlcoholicPattern.test(text) && !alcoholProductPattern.test(text);
}

function selectAvailableVariant(product: DrinkQuizProduct) {
  const prices = product.variant_prices || {};
  const stock = product.variant_stock || {};
  const variants = Object.entries(prices)
    .map(([size, value]) => ({ size, price: Number(value), stock: Number(stock[size] ?? 0) }))
    .filter(variant => Number.isFinite(variant.price) && variant.price >= 0 && variant.stock > 0)
    .sort((a, b) => a.price - b.price);
  if (variants.length) return variants[0];
  if (Object.keys(prices).length || Object.keys(stock).length) return null;
  const price = Number(product.price);
  const available = Number(product.stock || 0);
  return Number.isFinite(price) && price >= 0 && available > 0
    ? { size: product.size_label || product.sizes?.[0], price, stock: available }
    : null;
}

function drinkScore(product: DrinkQuizProduct, answers: DrinkQuizAnswers) {
  const text = productText(product);
  const nonAlcoholic = isClearlyNonAlcoholicProduct(product);
  const abv = productAbv(product);
  const strength = answers.strength;
  if (answers.drinkType === 'Alcohol-free' && !nonAlcoholic) return Number.NEGATIVE_INFINITY;
  if (strength === 'No alcohol' && (!nonAlcoholic || (abv !== null && abv > 0))) return Number.NEGATIVE_INFINITY;
  if (strength === 'Light (up to 5% ABV)' && (nonAlcoholic || (abv !== null && abv > 5))) return Number.NEGATIVE_INFINITY;
  if (strength === 'Medium (5–15% ABV)' && (nonAlcoholic || (abv !== null && (abv < 5 || abv > 15)))) return Number.NEGATIVE_INFINITY;
  if (strength === 'Strong (over 15% ABV)' && (nonAlcoholic || (abv !== null && abv <= 15))) return Number.NEGATIVE_INFINITY;

  let score = strength === 'No alcohol' || abv !== null ? 3 : 1;
  const typePattern = categoryPatterns[answers.drinkType];
  if (typePattern) score += typePattern.test(text) ? 4 : -2;
  if (answers.drinkType === 'Surprise me') score += 1;

  const tastePattern: Record<string, RegExp> = {
    'Crisp and fresh': /\b(crisp|fresh|citrus|lemon|lime|dry|sparkling)\b/i,
    'Sweet and fruity': /\b(sweet|fruit|berry|mango|pineapple|vanilla)\b/i,
    'Smooth and mellow': /\b(smooth|mellow|cream|creamy|soft)\b/i,
    'Smoky and bold': /\b(smok|peat|oak|bold|spice|spiced)\b/i
  };
  if (tastePattern[answers.taste]) score += tastePattern[answers.taste].test(text) ? 3 : -1;

  if (answers.tomorrow === 'Yes, keep it light' && abv !== null) {
    score += abv <= 5 ? 2 : -2;
  }
  if (answers.adventure === 'A little adventure' && product.brand) score += 1;
  if (answers.adventure === 'Keep it familiar' && product.brand) score += 1;
  return score;
}

function snackScore(product: DrinkQuizProduct, answer: string) {
  const text = productText(product);
  const patterns: Record<string, RegExp> = {
    'Salty bites': /\b(salt|crisps|chips|nuts|fries)\b/i,
    'Cheese and savoury': /\b(cheese|savoury|charcuterie)\b/i,
    'Something sweet': /\b(sweet|chocolate|candy|dessert|cake)\b/i,
    'Nyama choma style': /\b(nyama|grill|meat|wing|choma)\b/i
  };
  return patterns[answer]?.test(text) ? 4 : 0;
}

function getMatchingRule(
  product: DrinkQuizProduct,
  answers: DrinkQuizAnswers,
  rules: DrinkQuizProductRule[]
) {
  return rules
    .filter(rule => rule.product_id === product.id && answers[rule.answer_key] === rule.answer_value)
    .sort((a, b) => a.priority - b.priority
      || a.answer_key.localeCompare(b.answer_key)
      || a.answer_value.localeCompare(b.answer_value))[0];
}

function budgetMaximum(answer: string) {
  if (answer === 'Under KSh 3,000') return 3000;
  if (answer === 'KSh 3,000–6,000') return 6000;
  return Number.POSITIVE_INFINITY;
}

export function recommendDrinkQuizProducts(
  products: DrinkQuizProduct[],
  answers: DrinkQuizAnswers,
  rules: DrinkQuizProductRule[] = [],
  excludedProductIds: number[] = []
): DrinkQuizPick[] {
  const maxBudget = budgetMaximum(answers.budget);
  const excludedProducts = new Set(excludedProductIds);
  const candidates = products
    .filter(product => !excludedProducts.has(product.id)
      && product.is_souvenir !== true
      && product.is_available_now !== false
      && product.hide_product !== true
      && !['draft', 'hidden', 'inactive', 'archived', 'deleted'].includes((product.status || '').toLowerCase()))
    .map(product => ({ product, variant: selectAvailableVariant(product) }))
    .filter((entry): entry is { product: DrinkQuizProduct; variant: NonNullable<ReturnType<typeof selectAvailableVariant>> } => Boolean(entry.variant));
  const snacks = candidates
    .filter(({ product }) => isSnack(product))
    .map(entry => {
      const rule = getMatchingRule(entry.product, answers, rules);
      return {
        ...entry,
        rule,
        score: snackScore(entry.product, answers.snack)
          + (rule ? 10_000 - Math.min(rule.priority, 1_000) : 0)
      };
    })
    .filter(entry => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.variant.price - b.variant.price);
  const drinks = candidates
    .filter(({ product }) => !isSnack(product))
    .map(entry => {
      const rule = getMatchingRule(entry.product, answers, rules);
      const baseScore = drinkScore(entry.product, answers);
      return {
        ...entry,
        rule,
        score: !Number.isFinite(baseScore)
          ? baseScore
          : baseScore + (rule ? 10_000 - Math.min(rule.priority, 1_000) : 0)
      };
    })
    .filter(entry => entry.score >= 0)
    .sort((a, b) => b.score - a.score || a.variant.price - b.variant.price);

  if (!drinks.length) return [];
  const picks: DrinkQuizPick[] = [];
  let remaining = maxBudget;
  const snack = answers.snack === 'No snack, thanks'
    ? undefined
    : snacks.find(entry => entry.variant.price <= remaining);
  const selectedDrinks: typeof drinks = [];
  for (const drink of drinks) {
    if (selectedDrinks.length === 2) break;
    if (drink.variant.price <= remaining - (snack?.variant.price || 0)) {
      selectedDrinks.push(drink);
      remaining -= drink.variant.price;
    }
  }
  if (!selectedDrinks.length && drinks[0].variant.price <= maxBudget) selectedDrinks.push(drinks[0]);
  for (const entry of selectedDrinks) {
    const reason = entry.rule
      ? `Featured for ${entry.rule.answer_value}.`
      : entry.score >= 6 ? 'Strong match for your taste and drink style.' : 'A good fit from what is currently in stock.';
    picks.push({
      product: entry.product,
      size: entry.variant.size,
      price: entry.variant.price,
      reason,
      kind: 'drink',
      ...(entry.rule ? {
        adPriority: entry.rule.priority,
        ...(entry.rule.ad_label ? { adLabel: entry.rule.ad_label } : {})
      } : {})
    });
  }
  if (snack && selectedDrinks.reduce((sum, entry) => sum + entry.variant.price, 0) + snack.variant.price <= maxBudget) {
    const rule = snack.rule;
    picks.push({
      product: snack.product, size: snack.variant.size, price: snack.variant.price,
      reason: rule ? `Featured for ${rule.answer_value}.` : `Picked to go with ${answers.snack.toLowerCase()}.`,
      kind: 'snack',
      ...(rule ? {
        adPriority: rule.priority,
        ...(rule.ad_label ? { adLabel: rule.ad_label } : {})
      } : {})
    });
  }
  return picks;
}

export function isValidDrinkQuizAnswers(value: unknown): value is DrinkQuizAnswers {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const answers = value as Record<string, unknown>;
  return DRINK_QUIZ_QUESTIONS.every(question =>
    typeof answers[question.key] === 'string'
    && (question.options as readonly string[]).includes(answers[question.key] as string)
  );
}
