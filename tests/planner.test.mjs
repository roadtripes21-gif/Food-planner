import test from 'node:test';
import assert from 'node:assert/strict';
import { fillWeek, recencyPenalty, kindsOf } from '../js/planner.js';
import { RECIPES } from '../js/data/recipes.js';
import { CATALOGUE } from '../js/data/catalogue.js';
import { matchesFilters } from '../js/filters.js';

let seed = 1;
const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

test('fills all seven days with distinct recipes', () => {
  const days = fillWeek(Array(7).fill(null), { pool: RECIPES, rng });
  assert.equal(days.filter(Boolean).length, 7);
  assert.equal(new Set(days.map(d => d.id)).size, 7);
});

test('locked days are kept, others reshuffled', () => {
  const first = fillWeek(Array(7).fill(null), { pool: RECIPES, rng });
  first[2].locked = true;
  first[5].locked = true;
  const recent = first.map(d => d.id);
  const second = fillWeek(first, { pool: RECIPES, rng, recent });
  assert.equal(second[2], first[2]);
  assert.equal(second[5], first[5]);
  for (const i of [0, 1, 3, 4, 6]) assert.ok(!recent.includes(second[i].id), `day ${i} repeated ${second[i].id}`);
});

test('repeated reshuffles keep offering new recipes', () => {
  let recent = [];
  let days = Array(7).fill(null);
  const seen = new Set();
  for (let n = 0; n < 4; n++) {
    days = fillWeek(days, { pool: RECIPES, rng, recent });
    days.forEach(d => seen.add(d.id));
    recent = [...recent, ...days.map(d => d.id)];
  }
  assert.ok(seen.size >= 25, `only ${seen.size} distinct recipes in 4 shuffles`);
});

test('recency penalty fades with age', () => {
  const recent = Array.from({ length: 30 }, (_, i) => 'r' + i);
  assert.ok(recencyPenalty('r29', recent) < recencyPenalty('r10', recent));
  assert.equal(recencyPenalty('nope', recent), 1);
});

test('keeps portions of the day it replaces', () => {
  const start = Array(7).fill(null); start[0] = { id: RECIPES[0].id, servings: 5 };
  const out = fillWeek(start, { pool: RECIPES, rng, servings: 2 });
  assert.equal(out[0].servings, 5);
  assert.equal(out[1].servings, 2);
});

test('fills only with recipes that match the chosen filters, and keeps locked days', () => {
  const match = r => matchesFilters(r, new Set(['chicken', 'beef', 'pasta']), CATALOGUE);
  const locked = { id: RECIPES.find(r => !match(r)).id, servings: 2, locked: true };
  const days = fillWeek([locked, ...Array(6).fill(null)], { pool: RECIPES, match, rng });
  assert.equal(days[0], locked);
  for (const d of days.slice(1)) assert.ok(match(RECIPES.find(r => r.id === d.id)));
  const two = new Set(RECIPES.slice(0, 2).map(r => r.id));
  assert.equal(fillWeek(Array(7).fill(null), { pool: RECIPES, match: r => two.has(r.id), rng }).filter(Boolean).length, 2);
});

test('fills only the number of nights asked for', () => {
  const five = fillWeek(Array(7).fill(null), { pool: RECIPES, nights: 5, rng });
  assert.deepEqual(five.map(Boolean), [true, true, true, true, true, false, false]);
  // a full week reshuffled down to 5 clears the spare days, but never a locked one
  const full = fillWeek(Array(7).fill(null), { pool: RECIPES, rng });
  full[6].locked = true;
  const fewer = fillWeek(full, { pool: RECIPES, nights: 5, rng });
  assert.equal(fewer[6], full[6]);
  assert.deepEqual(fewer.map(Boolean), [true, true, true, true, false, false, true]);
});

test('reshuffles the days you already use before filling empty ones', () => {
  const start = Array(7).fill(null); start[5] = { id: RECIPES[0].id, servings: 2 };
  const out = fillWeek(start, { pool: RECIPES, nights: 3, rng });
  assert.deepEqual(out.map(Boolean), [true, true, false, false, false, true, false]);
});

test('never repeats a locked dish or its kind, and new picks differ from each other', () => {
  const byId = id => RECIPES.find(r => r.id === id);
  for (const kind of ['stir fry or noodles', 'curry', 'pasta']) {
    const locked = { id: RECIPES.find(r => kindsOf(r).includes(kind)).id, servings: 2, locked: true };
    for (let n = 0; n < 50; n++) {
      const days = fillWeek([null, null, locked, null, null, null, null], { pool: RECIPES, rng });
      const ids = days.map(d => d.id);
      assert.equal(new Set(ids).size, 7);
      const kinds = ids.flatMap(id => kindsOf(byId(id)));
      assert.equal(new Set(kinds).size, kinds.length, ids.join(', '));
    }
  }
});

test('still fills the week when every choice is the same kind', () => {
  const match = r => kindsOf(r).includes('pasta');
  assert.equal(fillWeek(Array(7).fill(null), { pool: RECIPES, match, rng }).filter(Boolean).length, 7);
});
