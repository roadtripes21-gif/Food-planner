// Everything that knows what Ocado's pages look like.
// It never touches the login form, checkout, payment, delivery slots or account settings.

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
  // The first "Add" button, and the + and number that replace it once the product is in the trolley
  add: 'button[data-test="counter-button"][data-synthetics="add-button"]',
  increase: 'button[data-test="counter:increment"]',
  quantity: 'input[data-test="quantity-in-basket"]',
  pageTitle: 'h1',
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

const quantityIn = async scope => {
  try { return Number(await scope.locator(SELECTORS.quantity).first().inputValue({ timeout: 500 })) || 0; } catch { return 0; }
};

/** Presses Add, then + until `packs` more are in the trolley. Returns how many Ocado accepted. */
async function addPacks(scope, packs, gapMs) {
  const add = scope.locator(SELECTORS.add).first();
  const increase = scope.locator(SELECTORS.increase).first();
  let done = 0;
  if (!await increase.isVisible()) {
    await add.click({ timeout: 8000 });
    // The + button only appears once Ocado has put the product in the trolley.
    try { await increase.waitFor({ timeout: 8000 }); }
    catch { throw new Error('Ocado did not confirm it was added'); }
    done = 1;
  }
  while (done < packs) {
    await sleep(gapMs);
    const before = await quantityIn(scope);
    try { await increase.click({ timeout: 4000 }); }
    catch { break; } // the + goes away at Ocado's maximum
    const end = Date.now() + 5000;
    let now;
    while ((now = await quantityIn(scope)) <= before && Date.now() < end) await sleep(150);
    if (now <= before) break;
    done++;
  }
  if (!done) throw new Error('Ocado would not add any more of this');
  return done;
}

/** Adds the first product in the search results that isn't an advert (or an advert if that's all there is). */
export async function addViaSearch(page, item, { searchUrl, slow = false }) {
  await page.goto(searchUrl.replace('{q}', encodeURIComponent(item.search)), { waitUntil: 'domcontentloaded' });
  const buyable = page.locator(SELECTORS.tile)
    .filter({ has: page.locator(`${SELECTORS.add}, ${SELECTORS.increase}`) });
  try { await buyable.first().waitFor({ timeout: 10000 }); } catch { return null; }
  await sleep(slow ? 2500 : 1000);
  const normal = buyable.filter({ hasNotText: 'This is a featured product' });
  const id = await (await normal.count() ? normal : buyable).first().getAttribute('data-test');
  const tile = page.locator(`[data-test=${JSON.stringify(id)}]`).first();
  const title = await textOf(tile.locator(SELECTORS.tileTitle));
  const packs = await addPacks(tile, item.packs, slow ? 1200 : 500);
  return { title: title || item.search, packs };
}

/** Adds a product pinned in products.json from its own page. */
export async function addViaPinned(page, url, item, { slow = false } = {}) {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await sleep(slow ? 3000 : 1500);
  const title = await textOf(page.locator(SELECTORS.pageTitle));
  const packs = await addPacks(page.locator('main').first(), item.packs, slow ? 1200 : 500);
  return { title: title || item.name, packs };
}
