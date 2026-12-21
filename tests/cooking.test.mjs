import test from 'node:test';
import assert from 'node:assert/strict';
import { findTimes, formatDuration, airFryer, appliancesFor, canCook } from '../js/cooking.js';
import { createTimers, clock } from '../js/timers.js';
import { RECIPES } from '../js/data/recipes.js';

const byId = id => RECIPES.find(r => r.id === id);
const times = s => findTimes(s).map(t => [t.label, t.min / 60, t.max / 60]);

test('finds the times in a step', () => {
  assert.deepEqual(times('Meanwhile, cook the rice in boiling salted water for 10-12 minutes, then drain.'), [['Cook the rice in boiling salted water', 10, 12]]);
  assert.deepEqual(times('Roast for about 1 hour 15 minutes until the juices run clear.'), [['Roast', 75, 75]]);
  assert.deepEqual(times('Roast for 25 minutes, add the tomatoes and roast for 20 minutes more.').map(t => t[1]), [25, 20]);
  assert.deepEqual(times('Add to the tin for the last hour.').map(t => t[1]), [60]);
  assert.deepEqual(times('Boil for 30 seconds.').map(t => t[1]), [0.5]);
  assert.deepEqual(times('Simmer for 1½ hours.').map(t => t[1]), [90]);
  for (const s of ['Cook the pasta for 2 minutes less than the packet.', 'Take it out of the fridge 30 minutes early.', 'Heat the oven to 200C/180C fan.', 'Add 150ml water.']) assert.deepEqual(findTimes(s), [], s);
  assert.equal(formatDuration(600, 720), '10-12 min');
  assert.equal(formatDuration(4500), '1 hr 15 min');
});

test('air fryer version: fan temperature, a fifth less time, only for the oven parts', () => {
  const a = airFryer(byId('chicken-tikka-traybake'));
  assert.equal(a.fit, 'good');
  assert.equal(a.steps[0], 'Heat the air fryer to 180C.');
  assert.match(a.steps[3], /^Roast for 20 minutes/);
  assert.match(a.steps[4], /10-12 minutes/, 'the rice is on the hob, so it keeps its time');
  assert.equal(a.time, 30);
  assert.match(airFryer(byId('cottage-pie')).steps.join(' '), /Boil the potatoes in salted water for 15 minutes/);
  assert.equal(airFryer(byId('cottage-pie')).fit, 'dish');
  for (const id of ['slow-beef-stew', 'sunday-roast-chicken', 'jerk-style-chicken-rice-bake']) assert.equal(airFryer(byId(id)).fit, 'no', id);
  assert.equal(airFryer(byId('spaghetti-bolognese') || RECIPES.find(r => !appliancesFor(r).has('oven'))), null);
  for (const r of RECIPES) {
    const v = airFryer(r);
    if (v?.steps) { assert.equal(v.steps.length, r.steps.length); assert.doesNotMatch(v.steps.join(' '), /NaN|undefined|C fan/, r.id); assert.ok(v.time <= r.time, r.id); }
  }
});

test('hides only what your kitchen cannot cook', () => {
  const stew = byId('slow-beef-stew'), tray = byId('chicken-tikka-traybake');
  assert.ok(RECIPES.every(r => canCook(r, ['oven', 'hob', 'blender'])));
  assert.equal(canCook(tray, ['hob']), false);
  assert.equal(canCook(tray, ['hob', 'airfryer']), true);
  assert.equal(canCook(stew, ['hob', 'airfryer']), false);
});

test('timers: run, pause, extend, finish', () => {
  let now = 0, saved;
  const t = createTimers({ now: () => now, save: l => { saved = JSON.stringify(l); } });
  const roast = t.add({ recipe: 'r', step: 3, label: 'Roast', total: 25 * 60000 });
  now = 5 * 60000;
  assert.equal(clock(t.left(roast)), '20:00');
  t.toggle(roast.id); now += 60000; t.toggle(roast.id);
  assert.equal(clock(t.left(roast)), '20:00');
  t.extend(roast.id, 60000);
  now += 21 * 60000;
  // reopened after being closed: still knows it has finished
  const again = createTimers({ now: () => now, load: () => JSON.parse(saved) });
  assert.deepEqual(again.tick().map(x => [x.label, x.state]), [['Roast', 'done']]);
  assert.deepEqual(again.tick(), []);
  again.remove(roast.id);
  assert.equal(again.list().length, 0);
});

test('a later step is lined up to finish with the first one', () => {
  let now = 0;
  const t = createTimers({ now: () => now });
  const roast = t.add({ recipe: 'r', step: 3, label: 'Roast', total: 25 * 60000 });
  const delay = t.delayToFinishWith(roast, 10 * 60000);
  assert.equal(delay, 15 * 60000);
  const rice = t.add({ recipe: 'r', step: 4, label: 'Rice', total: 10 * 60000, delay });
  now = delay;
  assert.deepEqual(t.tick().map(x => x.state), ['ready']);
  t.start(rice.id);
  assert.equal(t.left(rice), t.left(roast));
});
