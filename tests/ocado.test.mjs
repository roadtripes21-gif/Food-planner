import test from 'node:test';
import assert from 'node:assert/strict';
import { skip, withOcado } from './support/with-ocado.mjs';
import { ensureLoggedIn, addViaSearch, addViaPinned } from '../ocado-helper/ocado.mjs';

test('logged out: shows the login page once and leaves it alone until you are in', { skip }, () => withOcado({}, async ({ shop, context, page, opts }) => {
  let prompts = 0, opened = 0;
  context.on('page', () => opened++);
  const waiting = ensureLoggedIn(page, { ...opts, onLogin: () => prompts++ });
  await page.waitForSelector('#email');
  await page.fill('#email', 'half typed');
  await page.waitForTimeout(5000);
  assert.equal(opened, 0, 'no extra tabs');
  assert.deepEqual([shop.state.hits['/'], shop.state.hits['/login']], [1, 1], 'no reloading');
  assert.equal(await page.inputValue('#email'), 'half typed');
  assert.equal(prompts, 1);
  await page.click('button');
  assert.equal(await waiting, page);
}));

test('already logged in: carries on without asking', { skip }, () => withOcado({ loggedIn: true }, async ({ shop, page, opts }) => {
  await ensureLoggedIn(page, { ...opts, onLogin: () => assert.fail('should not ask') });
  assert.equal(shop.state.hits['/login'], undefined);
}));

test('login: noticed in another tab, and gives up cleanly', { skip }, () => withOcado({}, async ({ shop, context, page, opts }) => {
  await assert.rejects(ensureLoggedIn(page, { ...opts, waitMs: 1500 }), /Timed out/);
  const waiting = ensureLoggedIn(page, opts);
  await page.waitForSelector('#email');
  const other = await context.newPage();
  await other.goto(shop.url + '/do-login');
  assert.equal(await waiting, other);
  shop.state.loggedIn = false;
  const closed = assert.rejects(ensureLoggedIn(other, opts), /closed/);
  await other.waitForSelector('#email');
  await page.close(); await other.close();
  await closed;
}));

test('adds the first real result, in the right quantity', { skip }, () => withOcado({ loggedIn: true }, async ({ shop, page, search }) => {
  const got = async adding => { const r = await adding; return [r.title, r.packs]; };
  assert.deepEqual(await got(addViaSearch(page, { search: 'onions', packs: 3 }, search)), ['3 x Plain onions (500g)', 3]);
  assert.deepEqual(await got(addViaSearch(page, { search: 'garlic', packs: 2 }, search)), ['2 x Plain garlic (500g)', 2]);
  assert.deepEqual(await got(addViaPinned(page, shop.url + '/products/x/7', { name: 'Pinned', packs: 2 })), ['Pinned item', 2]);
  assert.equal((await addViaSearch(page, { search: 'garlic', packs: 1 }, search)).note, '3 already in your trolley, so now 4');
  shop.state.added['Plain garlic']--;
  assert.deepEqual(shop.state.added, { 'Plain onions': 3, 'Plain garlic': 2, 'Pinned item': 2 });
  assert.equal(await addViaSearch(page, { search: 'nothing', packs: 1 }, search), null);
}));

test('follows the product choices on the page', { skip }, () => withOcado({ loggedIn: true }, async ({ shop, page, search }) => {
  const need = { amount: 500, unit: 'g' };
  const add = async (q, pick) => { const r = await addViaSearch(page, { search: q, packs: 1, need, pick }, search); return [r.title, r.packs, r.note]; };
  assert.deepEqual(await add('rice', { value: true, noOrganic: true }), ['Plain rice (500g)', 1, '']);
  assert.deepEqual(await add('rice', { value: true }), ['Organic rice (500g)', 1, 'you already had 1 x Plain rice in your trolley']);
  assert.deepEqual(await add('beans', { brand: 'M&S', value: true }), ['Organic beans (500g)', 1, 'the M&S pack was far bigger than you need']);
  const dear = await addViaSearch(page, { search: 'peas', packs: 1, need: { amount: 1000, unit: 'g' }, pick: { brand: 'M&S', warnOver: 20 } }, search);
  assert.deepEqual([dear.cheaper.title, dear.cheaper.packs, dear.cheaper.saving], ['2 x Organic peas (500g)', 2, 3]);
  assert.deepEqual(await add('leeks', { brand: 'Heinz', noOrganic: true }), ['Plain leeks (500g)', 1, 'no Heinz one']);
  assert.ok(shop.state.searches.includes('Heinz leeks'));
}));
