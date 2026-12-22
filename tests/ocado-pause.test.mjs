import test from 'node:test';
import assert from 'node:assert/strict';
import { skip, quiet, withOcado } from './support/with-ocado.mjs';
import { fillTrolley } from '../ocado-helper/fill.mjs';
import { createControl } from '../ocado-helper/control.mjs';

const item = (name, packs = 1) => ({ name, search: name, packs });
async function filling({ shop, context }, items, extra = {}) {
  const control = createControl({ log: quiet });
  await control.attach(context, shop.url);
  const paused = [];
  const done = fillTrolley(context, { items }, { control, baseUrl: shop.url + '/', searchUrl: shop.url + '/search?q={q}', gapMs: [100, 100], log: quiet, onPause: p => paused.push(p), ...extra });
  done.catch(() => {});
  return { control, paused, done };
}

for (const addsAfterwards of [false, true]) {
  test(`stops when Ocado asks for a postcode, then carries on (Ocado adds the item itself: ${addsAfterwards})`, { skip }, () => withOcado({ loggedIn: true, needsAddress: true, addsAfterwards }, async t => {
    const { shop, page } = t;
    const { paused, done } = await filling(t, [item('carrots', 2), item('onions')]);
    await page.waitForSelector('#postcode');
    await page.fill('#postcode', 'AB1');
    await page.getByText('Ocado needs an answer from you').waitFor();
    await page.waitForTimeout(3000);
    assert.equal(await page.inputValue('#postcode'), 'AB1', 'the page was left alone');
    await page.click('#go');
    await page.waitForTimeout(1500);
    assert.deepEqual(shop.state.searches, ['carrots'], 'waits for Continue, not just for the pop-up to close');
    await page.click('#food-planner-bar button');
    const r = await done;
    assert.deepEqual(paused, ['Check if we deliver to you']);
    assert.deepEqual(shop.state.added, { 'Plain onions': 1, 'Plain carrots': 2 });
    assert.equal(r.failed.length, 0);
  }));
}

test('Pause stops before the next item, and Continue carries on', { skip }, () => withOcado({ loggedIn: true }, async t => {
  const { shop, page } = t;
  const { paused, done } = await filling(t, [item('carrots'), item('onions')]);
  await page.locator('#food-planner-bar button', { hasText: 'Pause' }).click();
  await page.getByText('The page is yours').waitFor();
  const seen = shop.state.searches.length;
  await page.waitForTimeout(2000);
  assert.equal(shop.state.searches.length, seen);
  assert.deepEqual(paused, ['']);
  await page.click('#food-planner-bar button');
  assert.equal((await done).added.length, 2);
}));

test('logged out part way: asks for a login again; closing the window ends the run', { skip }, () => withOcado({ loggedIn: true }, async t => {
  const { shop, page, context } = t;
  let logins = 0;
  const { control, done } = await filling(t, [item('carrots'), item('onions'), item('garlic')], {
    onLogin: () => logins++, onProgress: n => { if (n === 1) shop.state.loggedIn = false; if (n === 2) control.pause(); },
  });
  await page.waitForSelector('#email', { timeout: 20000 });
  assert.equal(logins, 1);
  await page.click('button');
  await page.getByText('The page is yours').waitFor();
  for (const p of context.pages()) await p.close();
  control.resume();
  await assert.rejects(done, /window was closed/);
}));

test('two pack sizes for one item, with a pop-up part way: nothing is added twice', { skip }, () => withOcado({ loggedIn: true, needsAddress: true }, async t => {
  const { shop, page } = t;
  const { done } = await filling(t, [{ ...item('chicken'), need: { amount: 1300, unit: 'g' }, pick: { brand: 'M&S', value: true, warnOver: 20 } }]);
  await page.click('#go', { timeout: 15000 });
  await page.waitForTimeout(300);
  await page.click('#food-planner-bar button');
  const [got] = (await done).added;
  assert.deepEqual(shop.state.added, { 'M&S chicken': 1, 'M&S small chicken': 1 });
  assert.deepEqual([got.product, got.packs, got.note], ['M&S chicken (1kg) + M&S small chicken (300g)', 2, undefined]);
  assert.equal(got.swap.from.length, 2, 'a swap takes both out');
}));
