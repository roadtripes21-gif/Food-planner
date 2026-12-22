import test from 'node:test';
import assert from 'node:assert/strict';
import { summaryLines, summaryParts } from '../ocado-helper/report.mjs';
import { doneMessage } from '../ocado-helper/home.mjs';
import { newPairingCode, parsePairingCode, seal } from '../js/relay.js';
import { fillTrolley, swapItems } from '../ocado-helper/fill.mjs';
import { createControl } from '../ocado-helper/control.mjs';
import { skip, quiet, withOcado } from './support/with-ocado.mjs';

const dear = (name, saving) => ({ name, product: `M&S ${name}`, packs: 1, wanted: 1, cheaper: { title: `2 x Ocado ${name} (500g)`, packs: 2, cost: 2, paid: 2 + saving, saving } });
const result = { added: [dear('Peas', 0.5), dear('Chicken', 4.55), { name: 'Rice', product: 'Rice', packs: 1, wanted: 2, note: 'Ocado only allowed 1 of 2' }], notFound: ['Saffron'], failed: [] };

test('the summary lists dearer brand choices first, biggest difference first', () => {
  assert.deepEqual(summaryLines(result), [
    'Finished: 3 items added to your trolley.', '',
    'Your preferred brand cost more for 2 items (£5.05 in total):',
    '• Chicken: M&S Chicken is £6.55. 2 x Ocado Chicken (500g) is £2.00, so you paid £4.55 more',
    '• Peas: M&S Peas is £2.50. 2 x Ocado Peas (500g) is £2.00, so you paid £0.50 more', '',
    'Worth checking:', '• Rice: Ocado only allowed 1 of 2', '', 'Not found:', '• Saffron']);
});

test('a long summary is shortened to fit the message to the phone', async () => {
  const pairing = parsePairingCode(newPairingCode());
  const noise = () => Array.from({ length: 90 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join('');
  const many = { added: Array.from({ length: 60 }, (_, i) => ({ ...dear(noise(), i / 10 + 0.2), note: noise() })), notFound: [], failed: [] };
  const msg = await doneMessage(pairing, 60, many);
  assert.ok(msg.more > 0 && msg.dearer.length > 0 && msg.dearerCount === 60);
  assert.equal(msg.dearerKeys.length, msg.dearer.length);
  assert.equal(msg.dearerKeys[0], 59, 'keys point at the right items');
  await seal(pairing, { t: 'status', id: 'x', ref: 'y', ts: Date.now(), state: 'done', ...msg });
});

test('ticking and confirming in the Ocado window swaps only those, and only what the helper added', { skip }, () => withOcado({ loggedIn: true }, async ({ shop, context, page, search }) => {
  const control = createControl({ log: quiet });
  await control.attach(context, shop.url);
  const opts = { control, baseUrl: shop.url + '/', gapMs: [50, 50], log: quiet };
  shop.state.added = { 'M&S peas': 1, 'Organic rice': 2 }; // already in the trolley
  const pick = { brand: 'M&S', value: true, warnOver: 20 };
  const item = name => ({ name, search: name, packs: 1, need: { amount: 1000, unit: 'g' }, pick });
  const result = await fillTrolley(context, { items: [item('peas'), item('rice'), item('beans')] }, { ...opts, ...search });
  assert.deepEqual(shop.state.added, { 'M&S peas': 2, 'Organic rice': 2, 'M&S rice': 1, 'M&S beans': 1 });
  assert.match(result.added[0].note, /1 already in your trolley, so now 2/);
  assert.match(result.added[1].note, /you already had 2 x Organic rice in your trolley/);

  let swapping;
  control.finish(summaryParts(result), keys => { swapping = swapItems(context, result, keys, opts); });
  const boxes = page.locator('#food-planner-report input');
  await boxes.nth(2).waitFor();
  if (process.env.SHOT) { await page.setViewportSize({ width: 1280, height: 720 }); await boxes.nth(0).check(); await page.screenshot({ path: process.env.SHOT }); await boxes.nth(0).uncheck(); }
  await page.locator('label', { hasText: 'peas' }).locator('input').check();
  await page.locator('label', { hasText: 'rice' }).locator('input').check();
  await page.waitForTimeout(900); // the page asks for news every 0.7s: ticks must survive it
  await page.getByText('Confirm: swap 2 items').click();
  await page.waitForTimeout(100);
  await swapping;
  assert.deepEqual(shop.state.added, { 'M&S peas': 1, 'Organic rice': 4, 'M&S rice': 0, 'M&S beans': 1, 'Organic peas': 2 });
  assert.equal(result.swapped.length, 2);
  assert.deepEqual(result.added.map(a => a.product), ['2 x Organic peas (500g)', '2 x Organic rice (500g)', 'M&S beans (1kg)']);
  assert.deepEqual(summaryParts(result).choices.map(c => c.key), [2], 'the one you left can still be swapped');

  // You took the beans out yourself: nothing is put in their place.
  shop.state.added['M&S beans'] = 0;
  await swapItems(context, result, [2, 0, 99], opts);
  assert.deepEqual(result.notSwapped, ['beans: you had already taken it out']);
  assert.equal(shop.state.added['Organic beans'], undefined);
}));

test('a pop-up part way through a swap does not swap twice', { skip }, () => withOcado({ loggedIn: true }, async ({ shop, context, page, search }) => {
  const control = createControl({ log: quiet });
  await control.attach(context, shop.url);
  const opts = { control, baseUrl: shop.url + '/', gapMs: [50, 50], log: quiet };
  const result = await fillTrolley(context, { items: [{ name: 'peas', search: 'peas', packs: 1, need: { amount: 1000, unit: 'g' }, pick: { brand: 'M&S', warnOver: 20 } }] }, { ...opts, ...search });
  shop.state.needsAddress = true;
  const swapping = swapItems(context, result, [0], opts);
  await page.click('#go', { timeout: 15000 });
  await page.waitForTimeout(300);
  await page.click('#food-planner-bar button');
  await swapping;
  assert.deepEqual(shop.state.added, { 'M&S peas': 0, 'Organic peas': 2 });
}));

test('the summary stays in the Ocado window until you close it', { skip }, () => withOcado({ loggedIn: true }, async ({ shop, context, page }) => {
  const control = createControl({ log: quiet });
  await control.attach(context, shop.url);
  control.finish(summaryParts(result));
  await page.goto(shop.url + '/');
  await page.getByText('Your preferred brand cost more').waitFor();
  assert.equal(await page.locator('#food-planner-report input').count(), 0, 'no tick boxes when nothing can act on them');
  await page.getByRole('button', { name: 'Close' }).click();
  await page.locator('#food-planner-report').waitFor({ state: 'detached' });
  assert.equal(control.state().summary, null);
}));
