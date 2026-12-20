import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLine, matchIngredient, toBase, buildShoppingList, formatAmount, formatIngredientQty, niceNumber, allowedByDiet, recipeCost, guessFlags } from '../js/ingredients.js';
import { CATALOGUE } from '../js/data/catalogue.js';
import { RECIPES } from '../js/data/recipes.js';

test('parseLine handles common formats', () => {
  assert.deepEqual(pick(parseLine('2 tbsp olive oil, plus extra')), { q: 2, u: 'tbsp', n: 'olive oil', prep: 'plus extra' });
  assert.deepEqual(pick(parseLine('500g chicken thighs, diced')), { q: 500, u: 'g', n: 'chicken thighs', prep: 'diced' });
  assert.deepEqual(pick(parseLine('1 x 400g tin chopped tomatoes')), { q: 400, u: 'g', n: 'chopped tomatoes', prep: '' });
  assert.deepEqual(pick(parseLine('½ tsp salt')), { q: 0.5, u: 'tsp', n: 'salt', prep: '' });
  assert.deepEqual(pick(parseLine('1½ tbsp honey')), { q: 1.5, u: 'tbsp', n: 'honey', prep: '' });
  assert.deepEqual(pick(parseLine('1-2 red chillies (deseeded)')), { q: 2, u: '', n: 'red chillies', prep: 'deseeded' });
  assert.deepEqual(pick(parseLine('3 garlic cloves, crushed')), { q: 3, u: '', n: 'garlic cloves', prep: 'crushed' });
  assert.deepEqual(pick(parseLine('2 cloves garlic')), { q: 2, u: 'clove', n: 'garlic', prep: '' });
  assert.deepEqual(pick(parseLine('Salt and pepper')), { q: null, u: '', n: 'Salt and pepper', prep: '' });
  assert.deepEqual(pick(parseLine('1 can coconut milk')), { q: 1, u: 'tin', n: 'coconut milk', prep: '' });
  assert.equal(parseLine('8oz cheddar').q, 227);
});
const pick = o => ({ q: o.q, u: o.u, n: o.n, prep: o.prep });

test('matchIngredient finds catalogue keys from messy names', () => {
  assert.equal(matchIngredient('chicken thigh fillets', CATALOGUE), 'chicken thigh fillets');
  assert.equal(matchIngredient('Red Onions', CATALOGUE), 'red onion');
  assert.equal(matchIngredient('garlic cloves', CATALOGUE), 'garlic');
  assert.equal(matchIngredient('large brown onion', CATALOGUE), 'onion');
  assert.equal(matchIngredient('finely chopped fresh coriander', CATALOGUE) !== null, true);
  assert.equal(matchIngredient('unicorn tears', CATALOGUE), null);
});

test('toBase converts units', () => {
  const garlic = CATALOGUE['garlic'];
  assert.deepEqual(toBase(2, 'clove', garlic), { amount: 2, base: 'each' });
  assert.deepEqual(toBase(1, 'kg', CATALOGUE['carrot']), { amount: 1000, base: 'g' });
  assert.deepEqual(toBase(2, '', CATALOGUE['carrot']), { amount: 200, base: 'g' });
  assert.equal(toBase(null, 'g', garlic), null);
});

test('shopping list merges duplicates across recipes and scales servings', () => {
  const r1 = { title: 'A', serves: 2, ingredients: [{ q: 1, u: '', n: 'onion' }, { q: 200, u: 'g', n: 'mushrooms' }] };
  const r2 = { title: 'B', serves: 4, ingredients: [{ q: 2, u: '', n: 'onions' }, { q: null, u: '', n: 'salt' }, { q: 1, u: '', n: 'zorblax paste' }] };
  const list = buildShoppingList([{ recipe: r1, servings: 2 }, { recipe: r2, servings: 2 }], CATALOGUE, { cupboard: ['salt'] });
  const onion = list.items.find(i => i.key === 'onion');
  assert.equal(onion.amount, 2);
  assert.deepEqual(onion.recipes, ['A', 'B']);
  assert.equal(onion.packs, 1);
  assert.ok(list.skipped.find(i => i.key === 'salt'));
  assert.equal(list.unpriced, 1);
  assert.ok(list.total > 0);
  assert.equal(list.merged, 1);
});

test('extras and "have" items', () => {
  const r = { title: 'A', serves: 2, ingredients: [{ q: 1, u: '', n: 'onion' }] };
  const list = buildShoppingList([{ recipe: r, servings: 2 }], CATALOGUE, { have: ['onion'], extras: [{ name: 'milk', packs: 2 }] });
  assert.equal(list.items.length, 1);
  assert.equal(list.items[0].packs, 2);
  assert.equal(list.skipped[0].skipReason, 'have');
});

test('formatting', () => {
  assert.equal(formatAmount(1500, 'g'), '1.5kg');
  assert.equal(formatAmount(333, 'g'), '330g');
  assert.equal(niceNumber(1.5), '1½');
  assert.equal(niceNumber(0.33), '⅓');
  assert.equal(formatIngredientQty(2, 'clove'), '2 cloves');
  assert.equal(formatIngredientQty(0.5, 'tsp'), '½ tsp');
});

test('diet filter excludes fish by default list', () => {
  const fishy = RECIPES.filter(r => !allowedByDiet(r, ['fish', 'shellfish'], CATALOGUE));
  assert.ok(fishy.length >= 5);
  assert.deepEqual(guessFlags('smoked salmon fillets'), ['fish']);
});

test('every starter recipe has a sensible cost', () => {
  for (const r of RECIPES) {
    const c = recipeCost(r, 2, CATALOGUE);
    assert.ok(c > 0.5 && c < 40, `${r.id} cost ${c}`);
  }
});
