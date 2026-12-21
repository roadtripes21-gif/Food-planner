import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startFakeOcado } from './support/fake-ocado.mjs';
import { ensureLoggedIn, addViaSearch, addViaPinned } from '../ocado-helper/ocado.mjs';

let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch {}
const skip = chromium ? false : 'Playwright is not installed';
const quiet = () => {};

async function withOcado(opts, fn) {
  const shop = await startFakeOcado(opts);
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    await fn({ shop, context, page: await context.newPage(), opts: { baseUrl: shop.url + '/', log: quiet }, search: { searchUrl: shop.url + '/search?q={q}' } });
  } finally { await browser.close(); shop.close(); }
}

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
  assert.deepEqual(await addViaSearch(page, { search: 'onions', packs: 3 }, search), { title: 'Plain onions', packs: 3 });
  assert.deepEqual(await addViaSearch(page, { search: 'garlic', packs: 2 }, search), { title: 'Plain garlic', packs: 2 });
  assert.deepEqual(await addViaPinned(page, shop.url + '/products/x/7', { name: 'Pinned', packs: 2 }), { title: 'Pinned item', packs: 2 });
  assert.deepEqual(shop.state.added, { 'Plain onions': 3, 'Plain garlic': 2, 'Pinned item': 2 });
  assert.equal(await addViaSearch(page, { search: 'nothing', packs: 1 }, search), null);
}));
