import test from 'node:test';
import assert from 'node:assert/strict';
import { amountNote, cheaperThanBrand, choose, describe, parseSize, parsePrice, packsFor, sizeOf } from '../ocado-helper/choose.mjs';
import { validateBasket } from '../ocado-helper/lib.mjs';
import { basketFromList, stillToBuy } from '../js/basket.js';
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
const pick = (list, item, rules) => choose([list], item, rules).buys.flatMap(b => [b.product.title, b.packs]);

test('reads sizes and prices', () => {
  assert.deepEqual(parseSize('4 x 400ml'), { amount: 1600, unit: 'ml', count: 4 });
  assert.deepEqual(parseSize('1.5kg'), { amount: 1500, unit: 'g' });
  assert.deepEqual(parseSize('6 per pack'), { amount: 6, unit: 'each' });
  assert.deepEqual(parseSize('Ordinarily 50.0p per item'), { amount: 1, unit: 'each' });
  assert.equal(parseSize('Ordinarily £2.00 per kilo'), null);
  assert.equal(parsePrice('£2.86'), 2.86);
  assert.equal(parsePrice('75p'), 0.75);
  assert.equal(packsFor({ packs: 3 }, { size: '500g' }), 3);
  assert.equal(packsFor({ packs: 1, need: { amount: 1200, unit: 'g' } }, { size: '500g' }), 3);
});

test('best value is the cheapest way to cover what the recipes need', () => {
  assert.deepEqual(pick(CHICKEN, chicken, { value: true }), ['Ocado British Chicken Breast Fillets', 1]);
  assert.deepEqual(pick(CHICKEN, { ...chicken, need: { amount: 300, unit: 'g' } }, { value: true }), ['Ocado 2 Skinless British Chicken Breast Fillets', 1]);
});

test('preferred brand, avoiding organic', () => {
  assert.deepEqual(pick(CHICKEN, chicken, { brand: 'M&S', value: true, noOrganic: true }), ['M&S Oakham Gold Chicken Breast Fillets 300g', 2]);
  assert.deepEqual(pick(CHICKEN, chicken, { brand: 'm&s', noOrganic: true }), ['M&S Oakham Gold Chicken Breast Fillets 1kg', 1]);
  assert.equal(pick(CHICKEN, chicken, { brand: 'M&S organic', noOrganic: true })[0], 'M&S Organic British Chicken Breast Fillets');
  assert.equal(choose([CHICKEN], chicken, { brand: 'Waitrose', value: true }).brandFound, false);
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
  assert.equal(choose([only], { search: 'kale', packs: 1 }, { noOrganic: true }).organic, true);
  assert.equal(choose([[]], chicken, {}), null);
});

test('choices travel from the app to the helper', () => {
  const recipe = { title: 'T', serves: 2, ingredients: [{ n: 'chicken breast fillets', q: 600, u: 'g' }, { n: 'garlic cloves', q: 2, u: '' }] };
  const list = buildShoppingList([{ recipe, servings: 4 }], CATALOGUE);
  const b = validateBasket(JSON.parse(JSON.stringify(basketFromList(list, '2026-12-28', {
    brand: '', value: true, noOrganic: true, warnOver: 20, items: { 'chicken breast fillets': { brand: 'M&S', noOrganic: false } },
  }))));
  const by = Object.fromEntries(b.items.map(i => [i.name, i]));
  assert.deepEqual(by['Chicken breast fillets'].pick, { brand: 'M&S', value: true, noOrganic: false, warnOver: 20 });
  assert.deepEqual(by['Chicken breast fillets'].need, { amount: 1200, unit: 'g', ...(CATALOGUE['chicken breast fillets'].each ? { each: CATALOGUE['chicken breast fillets'].each } : {}) });
  assert.deepEqual(by.Garlic.pick, { brand: '', value: true, noOrganic: true, warnOver: 20 });
  assert.deepEqual(by.Garlic.need, { amount: 20, unit: 'g', each: 50 });
  const odd = validateBasket({ version: 1, pick: 'x', items: [{ name: 'a', search: 'a', packs: 1, pick: { brand: 5 }, need: { amount: -1, unit: 'g' } }] });
  assert.deepEqual(odd.items[0], { name: 'a', search: 'a', packs: 1, pick: {} });
});

// Sizes as Ocado listed them on 21 Dec 2026.
test('buys enough whichever way Ocado sells it', () => {
  const packs = (need, title, size, price = 1) => packsFor({ packs: 9, need }, { title, size, price });
  const onions = { amount: 5, unit: 'each', each: 150 };
  assert.equal(packs(onions, 'Ocado Brown Onions', '3 per pack'), 2);
  assert.equal(packs(onions, 'Ocado Brown Onions', '1kg'), 1);
  assert.equal(packs({ amount: 800, unit: 'g', each: 250 }, 'M&S Sweet Potato Jackets', '2 per pack'), 2);
  assert.equal(packs({ amount: 400, unit: 'g', each: 100 }, 'Loose Carrot', 'Ordinarily 10.0p per item'), 4);
  assert.equal(packs({ amount: 1, unit: 'each', each: 30 }, 'Cook With M&S Coriander', '25g'), 1);
  assert.equal(packs({ amount: 14, unit: 'each' }, 'Oxo 12 Beef Stock Cubes', '71g'), 2);
  assert.equal(packs({ amount: 14, unit: 'each' }, 'Kallo Stock Cubes', '8 x 11g'), 2);
  assert.equal(packs({ amount: 300, unit: 'ml' }, 'Greek Yogurt', '150g'), 2);
  assert.equal(packs({ amount: 3, unit: 'each' }, 'Star Anise', '15g'), 9, 'no way to tell: the estimate');
  assert.deepEqual(sizeOf({ title: 'Beef Joint', size: 'Ordinarily £10.00 per kilo', price: 12.5 }), { amount: 1250, unit: 'g' });
});

test('best value never picks something too small or of unknown size for being cheap', () => {
  const carrots = results([['Ocado British Carrots', '1kg', 0.75], ['Loose Carrots', 'Ordinarily 10.0p per item', 0.1], ['Mystery Carrots', '', 0.05]]);
  const item = { search: 'carrots', packs: 1, need: { amount: 900, unit: 'g', each: 100 } };
  assert.deepEqual(pick(carrots, item, { value: true }), ['Ocado British Carrots', 1]);
  const milk = results([['Ocado Milk 1 Pint', '568ml', 0.85], ['Ocado Milk 4 Pints', '2.272L', 1.65]]);
  assert.deepEqual(pick(milk, { search: 'milk', packs: 2, usual: { amount: 2272, unit: 'ml' } }, { value: true }), ['Ocado Milk 4 Pints', 2]);
});

test('says when the amount needs checking', () => {
  const need = { amount: 1200, unit: 'g' };
  assert.equal(amountNote({ need }, [{ product: { title: 'x', size: '500g' }, packs: 3 }]), '');
  assert.equal(amountNote({ need }, [{ product: { title: 'x', size: '500g' }, packs: 1 }]), 'only 500g added, you need 1.2kg');
  assert.match(amountNote({ need: { amount: 3, unit: 'each' } }, [{ product: { title: 'x', size: '15g' }, packs: 1 }]), /could not compare.*need 3/);
  assert.equal(amountNote({ need: { amount: 200, unit: 'g' } }, [{ product: { title: 'x', size: '5kg', price: 9 }, packs: 1 }]), 'big pack: 5kg, you need 200g');
  assert.equal(amountNote({}, [{ product: { title: 'x', size: '5kg', price: 9 }, packs: 1 }]), '');
});

test('warns when the preferred brand costs more for about the same amount', () => {
  const rules = { brand: 'M&S', value: true, noOrganic: true, warnOver: 20 };
  const c = cheaperThanBrand([CHICKEN], chicken, rules, choose([CHICKEN], chicken, rules).buys);
  assert.deepEqual([c.buys[0].product.title, c.buys[0].packs, c.cost, c.paid, c.percent], ['Ocado British Chicken Breast Fillets', 1, 4.95, 9.5, 92]);
  const onions = results([['M&S Onions', '1kg', 0.95], ['Ocado Onions', '1kg', 0.95], ['Ocado Onions', '3 per pack', 0.5], ['Ocado Organic Onions', '1kg', 0.2]]);
  const it = { search: 'onions', packs: 1, need: { amount: 5, unit: 'each', each: 150 } };
  assert.equal(cheaperThanBrand([onions], it, rules, [{ product: onions[0], packs: 1 }]), null, 'same price; the small pack needs two; organic is ruled out');
  assert.equal(cheaperThanBrand([CHICKEN], chicken, { value: true, warnOver: 20 }, [{ product: CHICKEN[3], packs: 1 }]), null, 'only for a preferred brand');
  const beans = results([['M&S Beans', '400g', 1.2], ['Ocado Beans', '400g', 1]]);
  const at = warnOver => cheaperThanBrand([beans], { search: 'beans', packs: 1 }, { ...rules, warnOver }, [{ product: beans[0], packs: 1 }])?.percent;
  assert.deepEqual([at(10), at(20), at(30), at(0)], [20, 20, undefined, undefined], 'the percentage is yours to set; 0 is never');
});

test('packs you add yourself are on top of the recipes, and imported ingredients keep their amount', () => {
  const recipe = { title: 'T', serves: 2, ingredients: [{ n: 'carrots', q: 400, u: 'g' }, { n: 'zorblax', q: 700, u: 'g' }] };
  const list = buildShoppingList([{ recipe, servings: 2 }], CATALOGUE, { extras: [{ name: 'carrots', packs: 1 }, { name: 'milk', packs: 2 }] });
  const sent = Object.fromEntries(basketFromList(list, 'x').items.map(i => [i.name, i]));
  assert.equal(sent.Carrot.need.amount, 1400);
  assert.deepEqual(sent.Zorblax.need, { amount: 700, unit: 'g' });
  const milk = list.items.find(i => i.isExtra && i.key !== 'carrot');
  assert.deepEqual([sent[milk.name].packs, sent[milk.name].need, sent[milk.name].usual.amount], [2, undefined, milk.entry.pack]);
});

// What Ocado listed for each on 21 Dec 2026, and how many a recipe might want.
const PIECES = {
  'red onion': [2, 'Ocado Red Onions 3 per pack x1', ['Ocado Red Onions', '3 per pack', 1.05], ['Ocado Red Onions', '1kg', 0.95], ['M&S Red Cooking Onions', '1kg', 0.95]],
  'spring onion': [4, 'M&S Spring Onions Ordinarily 70.0p per item x1', ['M&S Spring Onions', 'Ordinarily 70.0p per item', 0.7], ['M&S Salad Onions', '125g', 1.6]],
  carrot: [2, 'M&S British Carrots 500g x1', ['Ocado British Carrots', '1kg', 0.75], ['M&S Baby Carrots', '200g', 2.5], ['M&S British Carrots', '500g', 0.55]],
  lemon: [1, 'Ocado Lemons Twin Pack 2 per pack x1', ['Ocado Lemons', '4 per pack', 1.2], ['Ocado Lemons Twin Pack', '2 per pack', 0.75], ['M&S Lemons', '5 per pack', 1.6]],
  'red pepper': [1, 'M&S Red Peppers 2 per pack x1', ['Ocado Red Peppers', '3 per pack', 2.1], ['M&S Red Peppers', '2 per pack', 1.6]],
  courgette: [4, 'Ocado Courgettes 500g x2', ['Ocado Courgettes', '500g', 1.39], ['M&S Courgettes', '325g', 1.45]],
  garlic: [4, 'Ocado Large Garlic Ordinarily 50.0p per item x1', ['Ocado Large Garlic', 'Ordinarily 50.0p per item', 0.5], ['Ocado Garlic', '4 per pack', 0.88]],
  avocado: [1, 'Ocado Medium Avocado Loose Ordinarily 75.0p per item x1', ['Ocado Medium Ripe & Ready Avocados', '2 per pack', 1.5], ['Ocado Medium Avocado Loose', 'Ordinarily 75.0p per item', 0.75]],
  'sweet potato': [4, 'M&S Sweet Potato Jackets 2 per pack x2', ['Ocado Sweet Potatoes', '3 per pack', 2.7], ['M&S Sweet Potato Jackets', '2 per pack', 2.25]],
};
for (const [name, [count, want, ...rows]] of Object.entries(PIECES)) {
  test(`needs ${count} ${name}: buys ${want}`, () => {
    const recipe = { title: 'T', serves: 2, ingredients: [{ n: name === 'garlic' ? 'garlic cloves' : name, q: count, u: '' }] };
    const [item] = validateBasket(basketFromList(buildShoppingList([{ recipe, servings: 2 }], CATALOGUE), 'x')).items;
    const { buys } = choose([results(rows)], item, { value: true, noOrganic: true });
    assert.equal(buys.map(b => `${b.product.title} ${b.product.size} x${b.packs}`).join(' + '), want);
    assert.equal(amountNote(item, buys), '');
  });
}

test('ticked items are not sent, and the total leaves them out', () => {
  const recipe = { title: 'T', serves: 2, ingredients: [{ n: 'leek', q: 1, u: '' }, { n: 'butter', q: 30, u: 'g' }, { n: 'zorblax', q: 1, u: '' }] };
  const list = buildShoppingList([{ recipe, servings: 2 }], CATALOGUE);
  const buy = stillToBuy(list, list.items.map(i => i.key).filter(k => k !== 'leek'));
  assert.deepEqual(basketFromList(buy, 'x').items.map(i => i.name), ['Leek']);
  assert.deepEqual([buy.total, buy.unpriced], [CATALOGUE.leek.price, 0]);
  assert.equal(list.items.length, 3, 'the list itself is unchanged');
});

test('a thumb of ginger is a thumb, not a pack: two recipes share one', () => {
  const list = buildShoppingList(['A', 'B'].map(title => ({ servings: 2, recipe: { title, serves: 2, ingredients: [{ n: 'ginger', q: 1, u: '', prep: 'a thumb, grated' }, { n: 'olives', q: 10, u: '' }] } })), CATALOGUE);
  const by = Object.fromEntries(validateBasket(basketFromList(list, 'x')).items.map(i => [i.name, i]));
  assert.deepEqual([by.Ginger.need.amount, by.Ginger.packs, by.Olives.need.amount], [50, 1, 80]);
  const ginger = results([['Ocado Root Ginger', '125g', 1.65], ['Natoora Root Ginger', '120g', 1.75]]);
  assert.deepEqual(pick(ginger, by.Ginger, { value: true }), ['Ocado Root Ginger', 1]);
});

test('one bigger pack beats several small ones, unless it costs much more or is far too big', () => {
  const need = (search, amount) => ({ search, packs: 2, need: { amount, unit: 'g' } });
  const mushrooms = results([['Ocado Chestnut Mushrooms', '250g', 1.1], ['M&S British White Mushrooms', '300g', 1], ['Ocado Family Pack Closed Cup Mushrooms', '625g', 2.1]]);
  for (const value of [true, false]) assert.deepEqual(pick(mushrooms, need('mushrooms', 600), { value }), ['Ocado Family Pack Closed Cup Mushrooms', 1]);
  assert.deepEqual(pick(mushrooms, need('mushrooms', 500), { value: true }), ['Ocado Chestnut Mushrooms', 2], 'two that fit beat a big one with leftovers');
  const tins = results([['Ocado Chopped Tomatoes', '400g', 0.47], ['Cirio Chopped Tomatoes', '4 x 400g', 2.95]]);
  assert.deepEqual(pick(tins, need('chopped tomatoes', 1600), { value: true }), ['Ocado Chopped Tomatoes', 4]);
  const rice = results([['Rice', '500g', 1], ['Rice', '10kg', 1.5]]);
  assert.deepEqual(pick(rice, need('rice', 900), {}), ['Rice', 2]);
  const thighs = results([['Ocado Chicken Thigh Fillets', '450g', 4.31], ['M&S Chicken Thigh Fillets', '1kg', 10], ['M&S Chicken Thigh Fillets', '500g', 6.25]]);
  assert.deepEqual(pick(thighs, need('chicken thigh fillets', 900), { brand: 'Ocado' }), ['Ocado Chicken Thigh Fillets', 2], 'stays with your brand');
});

// Ocado's results on 22 Dec 2026 for Ed's shop, which came back with too much food and some wrong products.
const RULES = { brand: 'M&S', value: true, noOrganic: true };
const needs = (name, search, amount, unit = 'g', more = {}) => ({ name, search, packs: 1, need: { amount, unit, ...more } });
const buys = (item, ...lists) => describe(choose(lists.map((l, n) => results(l).map(p => ({ ...p, id: `${n}-${p.id}` }))), item, RULES).buys);

test('mixes pack sizes rather than leaving a lot over', () => {
  assert.equal(buys(needs('Chicken breast fillets', 'chicken breast fillets', 1280, 'g', { each: 160 }), [
    ['Ocado British Chicken Breast Fillets', '650g', 4.95], ['M&S Oakham Gold Chicken Breast Fillets', '1kg', 11], ['M&S Oakham Gold Chicken Breast Fillets', '300g', 4.75],
    ['M&S British Skinless Chicken Breast Fillets', '1.5kg', 14.5], ['M&S Oakham Mini Chicken Breast Fillets', '650g', 8]]),
  'M&S Oakham Gold Chicken Breast Fillets (1kg) + M&S Oakham Gold Chicken Breast Fillets (300g)');
  assert.equal(buys(needs('Minced beef', 'beef mince 5% fat', 600), [
    ['M&S 5% Fat Beef Mince', '500g', 5.2], ['M&S 5% Fat Beef Mince', '750g', 7.5], ['M&S 5% Fat Beef Mince', '1kg', 9.75], ['M&S 3% Fat Beef Mince', '250g', 3.25]]),
  'M&S 5% Fat Beef Mince (750g)');
});

test('fresh food in a far bigger pack loses to a smaller one, even from another brand', () => {
  const limes = [['Ocado Limes', '5 per pack', 1.2], ['M&S Limes', '5 per pack', 1.6], ['Ocado Limes Twin Pack', '2 per pack', 0.75]];
  const c = choose([results(limes)], needs('Lime', 'limes', 2, 'each', { each: 60 }), RULES);
  assert.deepEqual([describe(c.buys), c.brandTooBig], ['Ocado Limes Twin Pack (2 per pack)', true]);
  assert.equal(buys(needs('Mushrooms', 'mushrooms', 200), [
    ['Ocado Chestnut Mushrooms', '250g', 1.1], ['M&S British White Mushrooms', '300g', 1], ['Ocado Family Pack Chestnut Mushrooms', '485g', 2]]), 'M&S British White Mushrooms (300g)');
  assert.equal(buys(needs('Onion', 'brown onions', 1, 'each', { each: 150 }), [
    ['M&S Brown Cooking Onions', '3 per pack', 1.5], ['M&S Brown Cooking Onions', '1kg', 0.95]]), 'M&S Brown Cooking Onions (3 per pack)');
  const rice = [['M&S Rice', '750g', 1.35], ['Other Rice', '250g', 1.2]];
  assert.equal(buys({ ...needs('Rice', 'rice', 250), keeps: true }, rice), 'M&S Rice (750g)', 'rice keeps, so stay with the brand');
});

test('skips a different kind of product, even from your brand', () => {
  const rice = [['Tilda Fragrant Jasmine Rice', '500g', 3.1], ['M&S Microwave Coconut Jasmine Rice', '250g', 1]];
  const item = { ...needs('Jasmine rice', 'jasmine rice', 450), keeps: true };
  assert.equal(choose([results(rice)], item, RULES).brandFound, false);
  assert.equal(buys(item, rice, [['M&S Collection Thai Hom Mali Jasmine Rice', '500g', 3.5], ['M&S Jasmine Rice', '300g', 2.2, 2]]), 'M&S Collection Thai Hom Mali Jasmine Rice (500g)');
  assert.equal(buys({ ...needs('Penne', 'penne pasta', 250), keeps: true }, [['Garofalo Penne Pasta', '500g', 2.35], ['M&S Penne', '500g', 0.7], ['M&S Made Without Penne Pasta', '500g', 1.85], ['M&S Penne Pasta', '1kg', 1.35]]), 'M&S Penne (500g)');
  // The first aisle can hold nothing but prepared versions.
  assert.equal(buys(needs('Red cabbage', 'red cabbage', 1, 'each', { each: 800 }), [['M&S Braised Red Cabbage with Bramley Apple', '300g', 3.3], ['M&S Red Cabbage', 'Ordinarily 95.0p per item', 0.95, 2]]), 'M&S Red Cabbage');
  // Ocado can show the plain one only as an advert.
  assert.equal(buys(needs('Parsnip', 'parsnips', 300, 'g', { each: 120 }), [['M&S British Parsnips', '500g', 0.85, 0, true], ['M&S Crispy Roast Parsnips Serves 4', '600g', 5.75]]), 'M&S British Parsnips (500g)');
});
