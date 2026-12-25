import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const source = readFileSync(new URL('../lib/drinkQuiz.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;
const compiledModule = { exports: {} };
new Function('module', 'exports', compiled)(compiledModule, compiledModule.exports);
const experimentsSource = readFileSync(new URL('../lib/drinkQuizExperiments.ts', import.meta.url), 'utf8');
const experimentsCompiled = ts.transpileModule(experimentsSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;
const experimentsModule = { exports: {} };
new Function('module', 'exports', 'require', experimentsCompiled)(experimentsModule, experimentsModule.exports, require);
const {
  DRINK_QUIZ_VISIBLE_QUESTIONS,
  DRINK_QUIZ_EXPERIMENT_ANSWER_KEYS,
  DRINK_QUIZ_RULE_ANSWER_KEYS,
  isClearlyNonAlcoholicProduct,
  isValidDrinkQuizAnswers,
  recommendDrinkQuizProducts
} = compiledModule.exports;
const {
  assignDrinkQuizExperimentVariant,
  getDrinkQuizExperimentWinner,
  wilsonInterval
} = experimentsModule.exports;

const answers = {
  occasion: 'A night in',
  partySize: 'Two of us',
  strength: 'Light (up to 5% ABV)',
  drinkType: 'Beer or cider',
  adventure: 'Keep it familiar',
  taste: 'Crisp and fresh',
  tomorrow: 'Yes, keep it light',
  snack: 'Salty bites',
  budget: 'Under KSh 3,000'
};

test('validates every answer against the quiz choices', () => {
  assert.equal(isValidDrinkQuizAnswers(answers), true);
  assert.equal(isValidDrinkQuizAnswers({ ...answers, strength: 'Any strength' }), false);
  assert.equal(isValidDrinkQuizAnswers({ ...answers, occasion: undefined }), false);
});

test('keeps the customer flow to four quick questions with valid preference defaults', () => {
  assert.deepEqual(DRINK_QUIZ_VISIBLE_QUESTIONS.map(question => question.key), [
    'occasion', 'drinkType', 'taste', 'budget'
  ]);
  assert.equal(isValidDrinkQuizAnswers({
    ...answers,
    partySize: 'No preference',
    adventure: 'No preference',
    tomorrow: 'No preference',
    strength: 'No preference',
    snack: 'No snack, thanks'
  }), true);
});

test('supports curated mappings for each customer-facing answer and refinement', () => {
  assert.deepEqual(DRINK_QUIZ_RULE_ANSWER_KEYS, [
    'occasion', 'drinkType', 'strength', 'taste', 'budget', 'snack'
  ]);
  assert.deepEqual(DRINK_QUIZ_EXPERIMENT_ANSWER_KEYS, DRINK_QUIZ_RULE_ANSWER_KEYS);
});

test('matches available drinks and snacks within the selected budget', () => {
  const picks = recommendDrinkQuizProducts([
    {
      id: 1, name: 'Crisp lager 4.5% ABV', category: 'Beer', description: 'Fresh and light',
      price: 1400, stock: 5, is_available_now: true
    },
    {
      id: 2, name: 'Strong stout 8% ABV', category: 'Beer',
      price: 900, stock: 5, is_available_now: true
    },
    {
      id: 3, name: 'Salted crisps', category: 'Snacks',
      price: 450, stock: 8, is_snack: true, is_available_now: true
    }
  ], answers);

  assert.deepEqual(picks.map(pick => [pick.product.id, pick.kind]), [[1, 'drink'], [3, 'snack']]);
  assert.ok(picks.reduce((total, pick) => total + pick.price, 0) <= 3000);
});

test('excludes unavailable variants and products that exceed budget or strength', () => {
  const picks = recommendDrinkQuizProducts([
    {
      id: 1, name: 'Crisp lager 4.5% ABV', category: 'Beer', price: 2800, stock: 10,
      variant_prices: { Pint: 2800 }, variant_stock: { Pint: 0 }, is_available_now: true
    },
    {
      id: 2, name: 'Crisp lager 4.5% ABV', category: 'Beer', price: 3500, stock: 5,
      is_available_now: true
    },
    {
      id: 3, name: 'Strong stout 8% ABV', category: 'Beer', price: 900, stock: 5,
      is_available_now: true
    },
    {
      id: 4, name: 'Crisp lager 4.5% ABV', category: 'Beer', price: 1000, stock: 5,
      status: 'hidden', is_available_now: true
    }
  ], answers);

  assert.deepEqual(picks, []);
});

test('keeps experiment assignment stable for a quiz session', () => {
  const firstAssignment = assignDrinkQuizExperimentVariant('experiment-1', 'session-1');
  assert.equal(assignDrinkQuizExperimentVariant('experiment-1', 'session-1'), firstAssignment);
  assert.ok(['A', 'B'].includes(firstAssignment));
  const variantACount = Array.from({ length: 1000 }, (_, index) =>
    assignDrinkQuizExperimentVariant('experiment-1', `session-${index}`)
  ).filter(variant => variant === 'A').length;
  assert.ok(variantACount > 400 && variantACount < 600);
});

test('uses conservative Wilson intervals and requires adequate samples for an experiment signal', () => {
  const interval = wilsonInterval(50, 100);
  assert.ok(interval);
  assert.ok(interval.lower < 0.5 && interval.upper > 0.5);
  assert.equal(getDrinkQuizExperimentWinner(
    { exposures: 50, orders: 40 },
    { exposures: 50, orders: 5 }
  ), null);
  assert.equal(getDrinkQuizExperimentWinner(
    { exposures: 200, orders: 150 },
    { exposures: 200, orders: 20 }
  ), 'A');
});

test('puts admin-curated matches first and preserves budget and live stock checks', () => {
  const wineAnswers = {
    ...answers,
    strength: 'Strong (over 15% ABV)',
    drinkType: 'Wine or bubbles',
    taste: 'No preference',
    tomorrow: 'No, I have time to unwind'
  };
  const picks = recommendDrinkQuizProducts([
    {
      id: 11, name: 'Amarula Cream Liqueur 17% ABV', category: 'Spirits',
      price: 1800, stock: 5, is_available_now: true
    },
    {
      id: 12, name: 'South African wine 13% ABV', category: 'Wine',
      price: 1200, stock: 5, is_available_now: true
    },
    {
      id: 13, name: 'Featured out of stock wine 16% ABV', category: 'Wine',
      price: 1000, stock: 0, is_available_now: true
    }
  ], wineAnswers, [
    { product_id: 11, answer_key: 'drinkType', answer_value: 'Wine or bubbles', priority: 1, ad_label: 'Taste of South Africa' },
    { product_id: 13, answer_key: 'drinkType', answer_value: 'Wine or bubbles', priority: 1, ad_label: 'Out of stock' }
  ]);

  assert.equal(picks[0].product.id, 11);
  assert.equal(picks[0].adLabel, 'Taste of South Africa');
  assert.equal(picks.some(pick => pick.product.id === 13), false);
  assert.ok(picks.reduce((total, pick) => total + pick.price, 0) <= 3000);
});

test('curated rules cannot bypass the non-alcoholic answer', () => {
  const noAlcoholAnswers = { ...answers, strength: 'No alcohol', drinkType: 'Surprise me' };
  const picks = recommendDrinkQuizProducts([
    {
      id: 21, name: 'Predator Energy Drink', category: 'Soft Drinks',
      price: 250, stock: 6, is_available_now: true
    },
    {
      id: 22, name: 'Whisky 40% ABV', category: 'Spirits',
      price: 1500, stock: 6, is_available_now: true
    }
  ], noAlcoholAnswers, [
    { product_id: 21, answer_key: 'strength', answer_value: 'No alcohol', priority: 1, ad_label: 'Energy choice' },
    { product_id: 22, answer_key: 'strength', answer_value: 'No alcohol', priority: 1, ad_label: 'Unsafe override' }
  ]);

  assert.deepEqual(picks.map(pick => pick.product.id), [21]);
});

test('an alcohol-free drink-type answer only recommends zero-alcohol products', () => {
  const picks = recommendDrinkQuizProducts([
    { id: 25, name: 'Coke', category: 'Soft Drinks', price: 200, stock: 5, is_available_now: true },
    { id: 26, name: 'Gin 40% ABV', category: 'Spirits', price: 1800, stock: 5, is_available_now: true }
  ], { ...answers, drinkType: 'Alcohol-free', strength: 'No preference', budget: 'Over KSh 6,000' });

  assert.deepEqual(picks.map(pick => pick.product.id), [25]);
});

test('curated products can override weak text matching but not hard strength exclusions', () => {
  const wineAnswers = {
    ...answers,
    drinkType: 'Wine or bubbles',
    strength: 'Light (up to 5% ABV)',
    taste: 'No preference',
    tomorrow: 'No, I have time to unwind'
  };
  const picks = recommendDrinkQuizProducts([
    {
      id: 31, name: 'South African Reserve', category: 'Imported',
      price: 1800, stock: 5, is_available_now: true
    },
    {
      id: 32, name: 'Strong Whisky 40% ABV', category: 'Spirits',
      price: 1500, stock: 5, is_available_now: true
    }
  ], wineAnswers, [
    { product_id: 31, answer_key: 'drinkType', answer_value: 'Wine or bubbles', priority: 1, ad_label: 'Curated wine' },
    { product_id: 32, answer_key: 'drinkType', answer_value: 'Wine or bubbles', priority: 1, ad_label: 'Invalid strength' }
  ]);

  assert.deepEqual(picks.map(pick => pick.product.id), [31]);
});

test('curated occasion matches rank selected in-stock products ahead of automatic matches', () => {
  const picks = recommendDrinkQuizProducts([
    { id: 33, name: 'Imported cider 4.5% ABV', category: 'Cider', price: 1200, stock: 6, is_available_now: true },
    { id: 34, name: 'Crisp local lager 4.5% ABV', category: 'Beer', price: 1000, stock: 6, is_available_now: true }
  ], { ...answers, occasion: 'Date night' }, [
    { product_id: 33, answer_key: 'occasion', answer_value: 'Date night', priority: 1, ad_label: 'Date night feature' }
  ]);

  assert.equal(picks[0].product.id, 33);
  assert.equal(picks[0].adLabel, 'Date night feature');
});

test('curated snack preferences are shown while budget and stock limits still apply', () => {
  const picks = recommendDrinkQuizProducts([
    { id: 35, name: 'Coke', category: 'Soft Drinks', price: 200, stock: 4, is_available_now: true },
    { id: 36, name: 'Snack Box', category: 'Snacks', price: 400, stock: 4, is_available_now: true },
    { id: 37, name: 'Snack Box XL', category: 'Snacks', price: 4000, stock: 4, is_available_now: true },
    { id: 38, name: 'Snack Box sold out', category: 'Snacks', price: 100, stock: 0, is_available_now: true }
  ], {
    ...answers,
    strength: 'No alcohol',
    drinkType: 'Alcohol-free',
    snack: 'Salty bites',
    budget: 'Under KSh 3,000'
  }, [
    { product_id: 36, answer_key: 'snack', answer_value: 'Salty bites', priority: 1, ad_label: 'Salty pick' },
    { product_id: 37, answer_key: 'snack', answer_value: 'Salty bites', priority: 1, ad_label: 'Over budget' },
    { product_id: 38, answer_key: 'snack', answer_value: 'Salty bites', priority: 1, ad_label: 'Out of stock' }
  ]);

  assert.equal(picks.some(pick => pick.product.id === 36 && pick.adLabel === 'Salty pick'), true);
  assert.equal(picks.some(pick => pick.product.id === 37 || pick.product.id === 38), false);
  assert.equal(picks.find(pick => pick.kind === 'drink')?.product.id, 35);
});

test('excludes products requested for swaps from subsequent matches', () => {
  const picks = recommendDrinkQuizProducts([
    { id: 41, name: 'Crisp lager 4.5% ABV', category: 'Beer', price: 1400, stock: 5, is_available_now: true },
    { id: 42, name: 'Fresh lager 4.2% ABV', category: 'Beer', price: 1500, stock: 5, is_available_now: true },
    { id: 43, name: 'Strong stout 8% ABV', category: 'Beer', price: 900, stock: 5, is_available_now: true }
  ], answers, [], [41]);

  assert.equal(picks.some(pick => pick.product.id === 41), false);
  assert.equal(picks[0]?.product.id, 42);
});

test('treats explicitly alcohol-free items as safe, but rejects products with non-zero ABV', () => {
  assert.equal(isClearlyNonAlcoholicProduct({ id: 51, name: 'Coke Zero', price: 100 }), true);
  assert.equal(isClearlyNonAlcoholicProduct({ id: 52, name: 'Alcohol-free beer', price: 1000 }), true);
  assert.equal(isClearlyNonAlcoholicProduct({ id: 53, name: 'Alcohol-free beer 0.5% ABV', price: 1000 }), false);
  assert.equal(isClearlyNonAlcoholicProduct({ id: 54, name: 'Amarula Cream Liqueur 17% ABV', price: 1800 }), false);
});
