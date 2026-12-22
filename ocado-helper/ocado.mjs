// Everything that knows what Ocado's pages look like.
// It never touches the login form, checkout, payment, delivery slots or account settings.

import { amountNote, cheaperThanBrand, chooseProduct, parsePrice, similarInTrolley } from './choose.mjs';

// ---------------------------------------------------------------------------
// SELECTORS - checked against ocado.com on 21 December 2026 (logged out).
// If items stop being added, Ocado has probably changed its site: fix it here.
// ---------------------------------------------------------------------------
export const SELECTORS = {
  // Header button when you are logged in / logged out
  loggedIn: '[data-test="account-dropdown-button"]',
  loggedOut: '[data-test="login-dropdown-button"]',
  // Cookie banner: we only ever say no to the advertising ones
  cookieDecline: /decline advertising cookies|reject all/i,
  // One product in the search results
  tile: '[data-test^="fop-wrapper"]',
  tileTitle: '[data-test="fop-title"]',
  tileSize: '[data-test="fop-size"] span',
  tilePrice: '[data-test="fop-price"]',
  // Heading on the first product of each aisle in the results
  section: '[data-test="breadcrumb-header"]',
  // The first "Add" button, and the + and number that replace it once the product is in the trolley
  add: 'button[data-test="counter-button"][data-synthetics="add-button"]',
  decrease: 'button[data-test="counter:decrement"]',
  increase: 'button[data-test="counter:increment"]',
  quantity: 'input[data-test="quantity-in-basket"]',
  pageTitle: 'h1',
  // A pop-up that covers the page and wants an answer (postcode, address and so on)
  prompt: '[role="dialog"][aria-modal="true"]',
};

const LOGIN_WAIT_MS = 10 * 60 * 1000;
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** 'in', 'out', or 'unknown' (still loading, not an Ocado shop page, or a page we don't recognise). Only looks; never navigates. */
export async function loginState(page, baseUrl) {
  try {
    if (new URL(page.url()).origin !== new URL(baseUrl).origin) return 'unknown';
    return await page.evaluate(s => {
      if (document.querySelector(s.loggedIn)) return 'in';
      if (document.querySelector(s.loggedOut)) return 'out';
      const flag = window.__INITIAL_STATE__?.session?.isLoggedIn;
      return flag === true ? 'in' : flag === false ? 'out' : 'unknown';
    }, { loggedIn: SELECTORS.loggedIn, loggedOut: SELECTORS.loggedOut });
  } catch { return 'unknown'; } // mid-navigation or closed
}

async function settledLoginState(page, baseUrl, ms) {
  const end = Date.now() + ms;
  let st;
  while ((st = await loginState(page, baseUrl)) === 'unknown' && Date.now() < end) await sleep(300);
  return st;
}

async function declineCookies(page) {
  try { await page.getByRole('button', { name: SELECTORS.cookieDecline }).first().click({ timeout: 3000 }); }
  catch { /* no banner - fine */ }
}

/**
 * Makes sure you are logged in and returns the page to carry on with.
 * If you aren't, it opens Ocado's login page once and then leaves the window alone:
 * it only watches for the logged-in page to appear. You do the logging in.
 */
export async function ensureLoggedIn(page, { baseUrl, onLogin, waitMs = LOGIN_WAIT_MS, settleMs = 15000, log = console.log }) {
  const context = page.context();
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  const st = await settledLoginState(page, baseUrl, settleMs);
  if (st === 'in') { await declineCookies(page); return page; }

  // On a page we don't recognise (such as a security check), leave it showing for you to deal with.
  if (st === 'out') {
    await declineCookies(page);
    await page.goto(new URL('/login', baseUrl).href, { waitUntil: 'domcontentloaded' });
  }
  await page.bringToFront();
  log('\n\x07>>> PLEASE LOG IN TO OCADO');
  log('>>> Go to the browser window the helper opened and log in there yourself.');
  log('>>> The helper never sees your details. It carries on by itself once you are in.');
  log(`>>> Waiting up to ${Math.round(waitMs / 60000)} minutes...`);
  try { onLogin?.(); } catch {}

  const end = Date.now() + waitMs;
  while (Date.now() < end) {
    const pages = context.pages();
    if (!pages.length) throw new Error('The Ocado window was closed before you logged in');
    for (const p of pages) {
      if (await loginState(p, baseUrl) === 'in') { log('Logged in. Continuing.'); await declineCookies(p); return p; }
    }
    await sleep(1000);
  }
  throw new Error('Timed out waiting for you to log in to Ocado');
}

async function textOf(loc) {
  try { return (await loc.first().innerText({ timeout: 2000 })).trim().split('\n')[0].slice(0, 120); } catch { return ''; }
}

/** Thrown when Ocado puts a question on the page that only you can answer. */
export class NeedsYou extends Error {
  constructor(prompt, sofar) { super(prompt); this.sofar = sofar; }
}

/** Thrown when a page comes back logged out, before anything is added to it. */
export class LoggedOut extends Error {}

async function openShopPage(page, url) {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  if (await loginState(page, url) !== 'out') return;
  await sleep(1500); // look twice: the header may still have been loading
  if (await loginState(page, url) === 'out') throw new LoggedOut('Logged out of Ocado');
}

/** The heading of a pop-up Ocado has open over the page (such as "Check if we deliver to you"), or null. */
export async function openPrompt(page) {
  try {
    return await page.evaluate(sel => {
      for (const d of document.querySelectorAll(sel)) {
        if (d.closest('#onetrust-consent-sdk') || !d.checkVisibility({ checkVisibilityCSS: true }) || !d.getBoundingClientRect().height) continue;
        return ((d.querySelector('h1,h2,h3')?.innerText || d.innerText).trim().split('\n')[0] || 'A question').slice(0, 80);
      }
      return null;
    }, SELECTORS.prompt);
  } catch { return null; }
}

/** How many of this product are in the trolley, going by its + button and number. */
async function inTrolley(scope) {
  if (!await scope.locator(SELECTORS.increase).first().isVisible()) return 0;
  try { return Math.max(1, Number(await scope.locator(SELECTORS.quantity).first().inputValue({ timeout: 500 })) || 0); } catch { return 1; }
}

/**
 * Presses Add, then + until `packs` more are in the trolley. Returns { packs: how many Ocado accepted, already: how many were there before }.
 * `sofar` is { title, start } from an earlier go that a prompt interrupted, so nothing is added twice.
 */
async function addPacks(page, scope, title, packs, gapMs, sofar) {
  const start = sofar?.title === title ? sofar.start : await inTrolley(scope);
  const stopIfAsked = async () => {
    const prompt = await openPrompt(page);
    if (prompt) throw new NeedsYou(prompt, { title, start });
  };
  let have = await inTrolley(scope);
  while (have < start + packs) {
    await stopIfAsked();
    const button = scope.locator(have ? SELECTORS.increase : SELECTORS.add).first();
    try { await button.click({ timeout: 5000 }); }
    catch { await stopIfAsked(); break; } // the + goes away at Ocado's maximum
    const before = have;
    const end = Date.now() + 8000;
    while ((have = await inTrolley(scope)) <= before && Date.now() < end) { await stopIfAsked(); await sleep(80); }
    if (have <= before) break;
    if (have < start + packs) await sleep(gapMs);
  }
  if (have <= start) throw new Error(start ? 'Ocado would not add any more of this' : 'Ocado did not confirm it was added');
  return { packs: Math.min(have - start, packs), already: start };
}

/** Presses - until only `target` of this product are left in the trolley. */
async function takeOut(page, scope, target, gapMs) {
  let have = await inTrolley(scope);
  while (have > target) {
    const prompt = await openPrompt(page);
    if (prompt) throw new NeedsYou(prompt);
    await scope.locator(SELECTORS.decrease).first().click({ timeout: 5000 });
    const before = have;
    const end = Date.now() + 8000;
    while ((have = await inTrolley(scope)) >= before && Date.now() < end) await sleep(80);
    if (have >= before) throw new Error('Ocado did not take the old one out');
    if (have > target) await sleep(gapMs);
  }
}

function trolleyNotes(packs, wanted, already) {
  return [
    packs < wanted && `Ocado only allowed ${packs} of ${wanted}`,
    already && `${already} already in your trolley, so now ${already + packs}`,
  ].filter(Boolean);
}

/**
 * What's on a search page and can be bought, in Ocado's order. With `url`, reads that search
 * in the background instead, without leaving the page.
 */
async function readProducts(page, url = '') {
  const list = await page.evaluate(async ({ s, url }) => {
    const doc = url ? new DOMParser().parseFromString(await (await fetch(url)).text(), 'text/html') : document;
    const text = (el, sel) => el.querySelector(sel)?.textContent.trim() || '';
    let section = 0;
    const out = [];
    for (const el of doc.querySelectorAll(s.tile)) {
      const ad = el.textContent.includes('This is a featured product');
      if (!ad && el.querySelector(s.section)) section++; // the first product of each aisle carries its heading
      if (!el.querySelector(`${s.add}, ${s.increase}`)) continue;
      const have = el.querySelector(s.increase) ? Number(el.querySelector(s.quantity)?.value) || 1 : 0;
      out.push({ id: el.dataset.test, title: text(el, s.tileTitle), size: text(el, s.tileSize), price: text(el, s.tilePrice), section, ad, have });
    }
    return out;
  }, { s: SELECTORS, url });
  return list.map(p => ({ ...p, price: parsePrice(p.price) }));
}

const tileOf = (page, id) => page.locator(`[data-test=${JSON.stringify(id)}]`).first();

/** Opens a search and waits until its buttons work. False if nothing there can be bought. */
async function openSearch(page, url, { slow, sofar } = {}) {
  await openShopPage(page, url);
  const buttons = `${SELECTORS.add}, ${SELECTORS.increase}`;
  const buyable = page.locator(SELECTORS.tile).filter({ has: page.locator(buttons) });
  try { await buyable.first().waitFor({ timeout: 10000 }); }
  catch {
    const prompt = await openPrompt(page);
    if (prompt) throw new NeedsYou(prompt, sofar);
    return false;
  }
  // The buttons are drawn before Ocado's code is listening to them, and a press before that is lost.
  await page.waitForFunction(sel => Object.keys(document.querySelector(sel) || {}).some(k => k.startsWith('__reactProps')), buttons, { polling: 50, timeout: 2500 }).catch(() => {});
  await sleep(slow ? 1500 : 150);
  return true;
}

/** Searches for an item and adds the product that best fits its `pick` rules. */
export async function addViaSearch(page, item, opts) {
  const { searchUrl, slow = false, sofar, ours } = opts;
  const urlFor = term => searchUrl.replace('{q}', encodeURIComponent(term));
  const usualUrl = urlFor(item.search);
  let url = usualUrl;
  const products = await openSearch(page, url, opts) ? await readProducts(page) : [];
  let seen = products;
  let choice = chooseProduct(products, item, item.pick);
  const notes = [];
  if (item.pick?.brand && !choice?.brandFound) {
    // Not among the usual results: ask Ocado for the brand by name before settling for another.
    const brandUrl = urlFor(`${item.pick.brand} ${item.search}`);
    const found = await readProducts(page, brandUrl).catch(() => []);
    let branded = chooseProduct(found, item, item.pick);
    if (branded?.brandFound && await openSearch(page, brandUrl, opts)) {
      seen = await readProducts(page);
      branded = chooseProduct(seen, item, item.pick);
      url = brandUrl;
    }
    if (url === brandUrl && branded?.brandFound) choice = branded;
    else {
      notes.push(`no ${item.pick.brand} one`);
      if (url === brandUrl) { url = usualUrl; seen = products; await openSearch(page, url, opts); }
    }
  }
  if (!choice) return null;
  const { product } = choice;
  const title = product.title || item.search;
  if (choice.organic && item.pick?.noOrganic && !/organic/i.test(`${item.search} ${item.pick.brand || ''}`)) notes.push('only organic available');
  const { packs, already } = await addPacks(page, tileOf(page, product.id), title, choice.packs, slow ? 1200 : 300, sofar);
  notes.push(...trolleyNotes(packs, choice.packs, already), amountNote(item, product, packs));
  const others = similarInTrolley(seen, item, item.pick, product, ours);
  if (others.length) notes.push(`you already had ${others.join(' and ')} in your trolley`);
  const cheaper = choice.brandFound ? cheaperThanBrand(products, item, item.pick, { product, packs }) : null;
  return {
    id: product.id, title, packs, wanted: choice.packs, size: product.size, price: product.price, note: notes.filter(Boolean).join(', '),
    ...(cheaper ? { cheaper, swap: { from: { id: product.id, url, packs, already }, to: { id: cheaper.id, url: usualUrl, title: cheaper.title, packs: cheaper.packs } } } : {}),
  };
}

/**
 * Puts the cheaper product in, then takes out what the helper added of the dearer one. Anything
 * that was in the trolley before stays. `state` carries on from an earlier go that was interrupted.
 * Returns null once swapped, or the reason it left things as they were.
 */
export async function swapProduct(page, { from, to }, { slow = false, state = {} } = {}) {
  const gap = slow ? 1200 : 300;
  let at = '';
  const show = async ({ id, url }) => {
    if (at !== url) { await openSearch(page, url, { slow }); at = url; }
    const tile = tileOf(page, id);
    if (!await tile.isVisible()) throw new Error('Ocado no longer shows it');
    return tile;
  };
  if (state.target === undefined) {
    const have = await inTrolley(await show(from));
    if (have <= from.already) return 'you had already taken it out';
    state.target = Math.max(from.already, have - from.packs);
  }
  if (!state.added) {
    const tile = await show(to);
    const got = await addPacks(page, tile, to.title, to.packs, gap, state.sofar);
    if (got.packs < to.packs) {
      await takeOut(page, tile, got.already, gap);
      return `Ocado only had ${got.packs} of the ${to.packs} needed`;
    }
    state.added = true;
  }
  await takeOut(page, await show(from), state.target, gap);
  return null;
}

/** Adds a product pinned in products.json from its own page. */
export async function addViaPinned(page, url, item, { slow = false, sofar } = {}) {
  await openShopPage(page, url);
  await sleep(slow ? 3000 : 1500);
  const title = await textOf(page.locator(SELECTORS.pageTitle)) || item.name;
  const { packs, already } = await addPacks(page, page.locator('main').first(), title, item.packs, slow ? 1200 : 300, sofar);
  return { title, packs, wanted: item.packs, note: trolleyNotes(packs, item.packs, already).join(', ') };
}
