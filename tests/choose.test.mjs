import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseProduct, parseSize, parsePrice, packsFor } from '../ocado-helper/choose.mjs';
import { validateBasket } from '../ocado-helper/lib.mjs';
import { basketFromList } from '../js/basket.js';
import { buildShoppingList } from '../js/ingredients.js';
import { CATALOGUE } from '../js/data/catalogue.js';

const results = rows => rows.map(([title, size, price, section = 1, ad = false], i) => ({ id: String(i), title, size, price, section, ad }));
// Titles, sizes and prices as Ocado listed them on 21 Dec 2026.
const CHICKEN = results([
  ['Shazans Chicken Diced Breast', '450g', 4.35, 0, true],
  ['Packington Free Range Skin On Chicken Breasts', '480g', 9.85],
  ['Ocado 2 Skinless British Chicken Breast Fillets', '350g', 2.86],
  ['M&S Oakham Gold Chicken Breast Fillets 1kg', '1kg', 11],
  ['Ocado British Chicken Breast Fillets', '650g', 4.95],
  ['M&S Organic British Chicken Breast Fillets', '500g', 13.5],
  ['M&S Oakham Gold Chicken Breast Fillets 300g', '300g', 4.75],
]);
const chicken = { search: 'chicken breast fillets', packs: 1, need: { amount: 600, unit: 'g' } };
const pick = (list, item, rules) => { const c = chooseProduct(list, item, rules); return [c.product.title, c.packs]; };

test('reads sizes and prices', () => {
  assert.deepEqual(parseSize('4 x 400ml'), { amount: 1600, unit: 'ml' });
  assert.deepEqual(parseSize('1.5kg'), { amount: 1500, unit: 'g' });
  assert.deepEqual(parseSize('6 per pack'), { amount: 6, unit: 'each' });
  assert.deepEqual(parseSize('Ordinarily 50.0p per item'), { amount: 1, unit: 'each' });
  assert.equal(parseSize('Ordinarily £2.00 per kilo'), null);
  assert.equal(parsePrice('£2.86'), 2.86);
  assert.equal(parsePrice('75p'), 0.75);
  assert.equal(packsFor({ packs: 3 }, '500g'), 3);
  assert.equal(packsFor({ packs: 1, need: { amount: 1200, unit: 'g' } }, '500g'), 3);
});

test('best value is the cheapest way to cover what the recipes need', () => {
  assert.deepEqual(pick(CHICKEN, chicken, { value: true }), ['Ocado British Chicken Breast Fillets', 1]);
  assert.deepEqual(pick(CHICKEN, { ...chicken, need: { amount: 300, unit: 'g' } }, { value: true }), ['Ocado 2 Skinless British Chicken Breast Fillets', 1]);
});

test('preferred brand, avoiding organic', () => {
  assert.deepEqual(pick(CHICKEN, chicken, { brand: 'M&S', value: true, noOrganic: true }), ['M&S Oakham Gold Chicken Breast Fillets 300g', 2]);
  assert.deepEqual(pick(CHICKEN, chicken, { brand: 'm&s', noOrganic: true }), ['M&S Oakham Gold Chicken Breast Fillets 1kg', 1]);
  assert.equal(pick(CHICKEN, chicken, { brand: 'M&S organic', noOrganic: true })[0], 'M&S Organic British Chicken Breast Fillets');
  assert.equal(chooseProduct(CHICKEN, chicken, { brand: 'Waitrose', value: true }).brandFound, false);
});

test('never swaps to a different kind of product because it is cheaper', () => {
  const garlic = results([['Ocado Garlic', '4 per pack', 0.88], ['Ocado Organic Garlic', '4 per pack', 1.35], ['Garlic Bread', '200g', 0.5, 2]]);
  assert.equal(pick(garlic, { search: 'garlic bulbs', packs: 1 }, { value: true })[0], 'Ocado Garlic');
  const milk = results([['Biona Organic Coconut Milk', '400ml', 3.2], ['The Coconut Collab Coconut Cream 250ml', '250ml', 0.5], ['M&S Coconut Milk', '400ml', 1.1]]);
  assert.equal(pick(milk, { search: 'coconut milk', packs: 1, need: { amount: 400, unit: 'ml' } }, { value: true, noOrganic: true })[0], 'M&S Coconut Milk');
  const cheddar = results([['Arla LactoFREE Mature Cheddar Cheese', '200g', 2.5], ['Ocado Mature Cheddar Cheese', '350g', 3]]);
  assert.equal(pick(cheddar, { search: 'cheddar cheese', packs: 1 }, { value: true })[0], 'Ocado Mature Cheddar Cheese');
  assert.equal(pick(cheddar, { search: 'cheddar cheese', packs: 1 }, { value: true, brand: 'lactofree' })[0], 'Arla LactoFREE Mature Cheddar Cheese');
  const only = results([['Daylesford Organic Kale', '200g', 2]]);
  assert.equal(chooseProduct(only, { search: 'kale', packs: 1 }, { noOrganic: true }).organic, true);
  assert.equal(chooseProduct([], chicken, {}), null);
});

test('choices travel from the app to the helper', () => {
  const recipe = { title: 'T', serves: 2, ingredients: [{ n: 'chicken breast fillets', q: 600, u: 'g' }, { n: 'garlic cloves', q: 2, u: '' }] };
  const list = buildShoppingList([{ recipe, servings: 4 }], CATALOGUE);
  const b = validateBasket(JSON.parse(JSON.stringify(basketFromList(list, '2026-12-28', {
    brand: '', value: true, noOrganic: true, items: { 'chicken breast fillets': { brand: 'M&S', noOrganic: false } },
  }))));
  const by = Object.fromEntries(b.items.map(i => [i.name, i]));
  assert.deepEqual(by['Chicken breast fillets'].pick, { brand: 'M&S', value: true, noOrganic: false });
  assert.deepEqual(by['Chicken breast fillets'].need, { amount: 1200, unit: 'g' });
  assert.deepEqual(by.Garlic.pick, { brand: '', value: true, noOrganic: true });
  assert.equal(by.Garlic.need, undefined);
  const odd = validateBasket({ version: 1, pick: 'x', items: [{ name: 'a', search: 'a', packs: 1, pick: { brand: 5 }, need: { amount: -1, unit: 'g' } }] });
  assert.deepEqual(odd.items[0], { name: 'a', search: 'a', packs: 1, pick: {} });
});
