import test from 'node:test';
import assert from 'node:assert/strict';
import { recipeFacets, matchesFilters, optionCounts, FILTER_GROUPS } from '../js/filters.js';
import { RECIPES } from '../js/data/recipes.js';
import { CATALOGUE } from '../js/data/catalogue.js';

const R = (title, ingredients, extra = {}) => ({ id: title, title, time: 30, serves: 2, tags: [], ingredients: ingredients.map(n => ({ q: 1, u: '', n })), steps: [], ...extra });

test('detects protein and carbs from ingredients', () => {
  const f = recipeFacets(R('Spag bol', ['minced beef', 'spaghetti', 'onion']), CATALOGUE);
  assert.ok(f.has('beef') && f.has('pasta') && f.has('italian'));
  assert.ok(!f.has('veggie'));
  const v = recipeFacets(R('Veg curry', ['chickpeas', 'basmati rice', 'coconut milk']), CATALOGUE);
  assert.ok(v.has('veggie') && v.has('vegan') && v.has('rice'));
  const sp = recipeFacets(R('Sweet potato chilli', ['sweet potato', 'kidney beans']), CATALOGUE);
  assert.ok(sp.has('sweetpotato') && !sp.has('potato'));
});

test('OR within a group, AND across groups', () => {
  const sel = new Set(['chicken', 'beef', 'rice']);
  const list = RECIPES.filter(r => matchesFilters(r, sel, CATALOGUE));
  assert.ok(list.length > 0);
  for (const r of list) {
    const f = recipeFacets(r, CATALOGUE);
    assert.ok((f.has('chicken') || f.has('beef')) && f.has('rice'), r.title);
  }
});

test('no recipe is both vegetarian and meat', () => {
  for (const r of RECIPES) {
    const f = recipeFacets(r, CATALOGUE);
    if (f.has('veggie')) assert.ok(!['chicken', 'beef', 'pork', 'lamb', 'turkey', 'fish', 'seafood'].some(k => f.has(k)), r.title);
  }
});

test('every protein and carb option finds some starter recipes', () => {
  const counts = optionCounts(RECIPES, new Set(), CATALOGUE);
  for (const g of FILTER_GROUPS.filter(g => ['protein', 'carb'].includes(g.id))) for (const [id] of g.options) assert.ok(counts[id] > 0, id);
});
