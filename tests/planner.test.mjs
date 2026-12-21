import test from 'node:test';
import assert from 'node:assert/strict';
import { fillWeek, recencyPenalty } from '../js/planner.js';
import { RECIPES } from '../js/data/recipes.js';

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
