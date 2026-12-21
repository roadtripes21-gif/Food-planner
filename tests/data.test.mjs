import test from 'node:test';
import assert from 'node:assert/strict';
import { CATALOGUE, AISLES, FLAGS } from '../js/data/catalogue.js';
import { RECIPES } from '../js/data/recipes.js';

const UNITS = ['g', 'kg', 'ml', 'l', 'tsp', 'tbsp', '', 'clove', 'tin', 'pinch', 'bunch', 'pack'];
const ANIMAL = ['meat', 'poultry', 'pork', 'red-meat', 'fish', 'shellfish'];
const FISHY = ['fish', 'shellfish'];

test('recipe ids are unique', () => {
  const ids = RECIPES.map(r => r.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.match(id, /^[a-z0-9]+(-[a-z0-9]+)*$/);
});

test('recipe shape', () => {
  for (const r of RECIPES) {
    assert.ok(r.title && r.emoji && r.description, r.id);
    assert.equal(r.colors.length, 2, r.id);
    assert.ok(r.time >= 15 && r.time <= 180, r.id);
    assert.ok(r.serves > 0 && r.kcal > 0, r.id);
    assert.ok(r.steps.length >= 4 && r.steps.length <= 8, r.id + ' steps');
    assert.ok(r.ingredients.length > 0, r.id);
  }
});

test('ingredients exist, units valid', () => {
  for (const r of RECIPES) for (const ing of r.ingredients) {
    assert.ok(CATALOGUE[ing.n], `${r.id}: unknown ingredient "${ing.n}"`);
    assert.ok(UNITS.includes(ing.u), `${r.id}: bad unit "${ing.u}" for ${ing.n}`);
    assert.ok(ing.q === null || ing.q > 0, `${r.id}: bad q for ${ing.n}`);
  }
});

test('catalogue entries valid', () => {
  for (const [k, c] of Object.entries(CATALOGUE)) {
    assert.ok(AISLES.includes(c.aisle), `${k}: aisle ${c.aisle}`);
    assert.ok(['g', 'ml', 'each'].includes(c.base), `${k}: base`);
    assert.ok(c.pack > 0 && c.price > 0, `${k}: pack/price`);
    assert.ok(c.search, `${k}: search`);
    assert.ok(Array.isArray(c.flags) && c.flags.every(f => FLAGS.includes(f)), `${k}: flags ${c.flags}`);
    assert.equal(typeof c.cupboard, 'boolean', k);
    assert.ok(Array.isArray(c.aliases), k);
  }
});

test('aliases do not collide with other keys or aliases', () => {
  const seen = new Map();
  for (const [k, c] of Object.entries(CATALOGUE)) {
    for (const a of c.aliases) {
      assert.ok(!(a in CATALOGUE) || a === k, `alias "${a}" of ${k} is another key`);
      assert.ok(!seen.has(a) || seen.get(a) === k, `alias "${a}" used by ${seen.get(a)} and ${k}`);
      seen.set(a, k);
    }
  }
});

test('tin and clove units make sense', () => {
  for (const r of RECIPES) for (const ing of r.ingredients) {
    const c = CATALOGUE[ing.n];
    if (ing.u === 'tin') assert.ok(c.tin || c.base === 'each', `${r.id}: tin on ${ing.n}`);
    if (ing.u === 'clove') assert.equal(c.base, 'each', `${r.id}: clove on ${ing.n}`);
  }
});

test('enough vegetarian, vegan and fish recipes', () => {
  const flagsOf = r => new Set(r.ingredients.flatMap(i => CATALOGUE[i.n].flags));
  const veg = RECIPES.filter(r => !ANIMAL.some(f => flagsOf(r).has(f)));
  const fish = RECIPES.filter(r => FISHY.some(f => flagsOf(r).has(f)));
  assert.ok(veg.length >= 12, `vegetarian: ${veg.length}`);
  assert.ok(fish.length >= 5, `fish: ${fish.length}`);
  assert.ok(RECIPES.filter(r => r.tags.includes('vegan')).length >= 4);
  // tagged vegetarian recipes really are
  for (const r of RECIPES.filter(r => r.tags.includes('vegetarian'))) assert.ok(veg.includes(r), `${r.id} tagged vegetarian but has animal ingredient`);
  assert.ok(RECIPES.length >= 220, 'recipe count ' + RECIPES.length);
});
