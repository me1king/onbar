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
const module = { exports: {} };
new Function('module', 'exports', compiled)(module, module.exports);
const { isValidDrinkQuizAnswers, recommendDrinkQuizProducts } = module.exports;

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
