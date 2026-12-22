// Everything that knows what Ocado's pages look like.
// It never touches the login form, checkout, payment, delivery slots or account settings.

import { amountNote, cheaperThanBrand, choose, describe, parsePrice, similarInTrolley } from './choose.mjs';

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
 * `key` says which product this is. `sofar` is { key, start } from an earlier go that a prompt interrupted, so nothing is added twice.
 */
async function addPacks(page, scope, key, packs, gapMs, sofar) {
  const start = sofar?.key === key ? sofar.start : await inTrolley(scope);
  const stopIfAsked = async () => {
    const prompt = await openPrompt(page);
    if (prompt) throw new NeedsYou(prompt, { key, start });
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
async function openSearch(page, url, { slow } = {}) {
  await openShopPage(page, url);
  const buttons = `${SELECTORS.add}, ${SELECTORS.increase}`;
  const buyable = page.locator(SELECTORS.tile).filter({ has: page.locator(buttons) });
  try { await buyable.first().waitFor({ timeout: 10000 }); }
  catch {
    const prompt = await openPrompt(page);
    if (prompt) throw new NeedsYou(prompt);
    return false;
  }
  // The buttons are drawn before Ocado's code is listening to them, and a press before that is lost.
  await page.waitForFunction(sel => Object.keys(document.querySelector(sel) || {}).some(k => k.startsWith('__reactProps')), buttons, { polling: 50, timeout: 2500 }).catch(() => {});
  await sleep(slow ? 1500 : 150);
  return true;
}

/** Moves between search pages, opening each only when it isn't already showing. */
function browser(page, slow) {
  let at = '';
  return {
    async open(url) { if (at === url) return true; at = ''; const ok = await openSearch(page, url, { slow }); at = url; return ok; },
    async tile({ id, url }) {
      await this.open(url);
      const tile = tileOf(page, id);
      if (!await tile.isVisible()) throw new Error('Ocado no longer shows it');
      return tile;
    },
  };
}

/**
 * Searches for an item and adds what best fits its `pick` rules, which can be two pack sizes.
 * `state` carries on from an earlier go that was interrupted, so nothing is added twice.
 */
export async function addViaSearch(page, item, { searchUrl, slow = false, ours, state = {} }) {
  const urlFor = term => searchUrl.replace('{q}', encodeURIComponent(term));
  const pick = item.pick || {};
  const at = browser(page, slow);
  if (!state.plan) {
    const url = urlFor(item.search);
    const found = await at.open(url) ? (await readProducts(page)).map(p => ({ ...p, url })) : [];
    let lists = [found];
    let choice = choose(lists, item, pick);
    if (pick.brand && (!choice?.brandFound || choice.wasteful)) {
      // Your brand isn't among the usual results, or not in a good size: ask Ocado for it by name.
      const brandUrl = urlFor(`${pick.brand} ${item.search}`);
      const more = (await readProducts(page, brandUrl).catch(() => [])).map(p => ({ ...p, url: brandUrl }));
      lists = [found, more];
      choice = choose(lists, item, pick);
    }
    if (!choice) return null;
    state.plan = { ...choice, lists, added: [] };
  }
  const { buys, lists, added } = state.plan;
  for (const { product, packs } of buys.slice(added.length)) {
    added.push({ product, wanted: packs, ...await addPacks(page, await at.tile(product), product.id, packs, slow ? 1200 : 300, state.sofar) });
  }

  const got = added.map(a => ({ product: a.product, packs: a.packs }));
  const wanted = added.reduce((s, a) => s + a.wanted, 0);
  const total = added.reduce((s, a) => s + a.packs, 0);
  const others = similarInTrolley(lists, item, pick, buys, ours);
  const notes = [
    pick.brand && !state.plan.brandFound && `no ${pick.brand} one`,
    state.plan.brandTooBig && `the ${pick.brand} pack was far bigger than you need`,
    state.plan.organic && pick.noOrganic && !/organic/i.test(`${item.search} ${pick.brand || ''}`) && 'only organic available',
    ...trolleyNotes(total, wanted, added.reduce((s, a) => s + a.already, 0)),
    amountNote(item, got),
    others.length && `you already had ${others.join(' and ')} in your trolley`,
  ];
  const cheaper = cheaperThanBrand(lists, item, pick, got);
  const where = p => ({ id: p.id, url: p.url });
  return {
    ids: buys.map(b => b.product.id), title: describe(got), packs: total, wanted, note: notes.filter(Boolean).join(', '),
    price: got.every(b => b.product.price != null) ? got.reduce((s, b) => s + b.product.price * b.packs, 0) : null,
    ...(cheaper ? {
      cheaper: { title: describe(cheaper.buys), packs: cheaper.buys.reduce((s, b) => s + b.packs, 0), cost: cheaper.cost, paid: cheaper.paid, saving: cheaper.saving },
      swap: { from: added.map(a => ({ ...where(a.product), packs: a.packs, already: a.already })), to: cheaper.buys.map(b => ({ ...where(b.product), packs: b.packs })) },
    } : {}),
  };
}

/**
 * Puts the cheaper choice in, then takes out what the helper added of the dearer one. Anything
 * that was in the trolley before stays. `state` carries on from an earlier go that was interrupted.
 * Returns null once swapped, or the reason it left things as they were.
 */
export async function swapProduct(page, { from, to }, { slow = false, state = {} } = {}) {
  const gap = slow ? 1200 : 300;
  const at = browser(page, slow);
  if (!state.targets) {
    const targets = [];
    let ours = 0;
    for (const f of from) {
      const have = await inTrolley(await at.tile(f));
      ours += Math.max(0, have - f.already);
      targets.push(Math.max(Math.min(have, f.already), have - f.packs));
    }
    if (!ours) return 'you had already taken it out';
    state.targets = targets;
    state.done = [];
  }
  for (const t of to.slice(state.done.length)) {
    const got = await addPacks(page, await at.tile(t), t.id, t.packs, gap, state.sofar);
    state.done.push({ ...t, already: got.already });
    if (got.packs < t.packs) {
      for (const d of state.done) await takeOut(page, await at.tile(d), d.already, gap);
      return `Ocado only had ${got.packs} of the ${t.packs} needed`;
    }
  }
  for (const [i, f] of from.entries()) await takeOut(page, await at.tile(f), state.targets[i], gap);
  return null;
}

/** Adds a product pinned in products.json from its own page. */
export async function addViaPinned(page, url, item, { slow = false, state = {} } = {}) {
  await openShopPage(page, url);
  await sleep(slow ? 3000 : 1500);
  const title = await textOf(page.locator(SELECTORS.pageTitle)) || item.name;
  const { packs, already } = await addPacks(page, page.locator('main').first(), url, item.packs, slow ? 1200 : 300, state.sofar);
  return { title, packs, wanted: item.packs, note: trolleyNotes(packs, item.packs, already).join(', ') };
}
