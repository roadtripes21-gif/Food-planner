#!/usr/bin/env node
// Food Planner -> Ocado helper.
// Opens a visible browser, searches Ocado and adds items to your trolley.
// It NEVER handles your login, checkout, payment, delivery slots or account settings.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { VERSION, parseBasketInput, isOriginAllowed, isHostAllowed, allowedOrigins } from './lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROFILE_DIR = path.join(os.homedir(), '.food-planner-ocado-profile');
const PORT = 4747;
const HOST = '127.0.0.1';
const SEARCH_URL = process.env.FP_SEARCH_URL || 'https://www.ocado.com/search?q={q}';
const HOME_URL = 'https://www.ocado.com/';
const ITEM_TIMEOUT_MS = 45000;

// ---------------------------------------------------------------------------
// SELECTORS - Ocado changes its site from time to time and I could not test
// these live. If items stop being added, this is the place to fix things.
// "role" entries are accessible-name regexes; "css" entries are CSS selectors.
// ---------------------------------------------------------------------------
const SELECTORS = {
  // Cookie banner buttons (clicked if visible)
  cookieAccept: /accept all|accept cookies|accept/i,
  // Sign-in link/button (visible => you are NOT logged in)
  signIn: /^\s*(sign in|log in|login)\s*$/i,
  // Something that only shows when logged in
  account: /my account|account/i,
  // A product tile on a search results page (first match with an enabled Add button wins)
  productTile: 'article, li[data-test*="product" i], [data-test*="product-card" i], [data-test*="fop" i], [class*="productCard" i], [class*="fop-item" i]',
  // Add-to-trolley button inside a tile
  addButton: /^\s*add\b|add to (trolley|basket)|add item/i,
  // Increase-quantity button (after the first Add)
  increaseButton: /increase|^\s*\+\s*$|add one|more/i,
  // CSS fallbacks for add / increase buttons
  addCss: 'button[data-test*="add" i], button[aria-label*="add" i]',
  increaseCss: 'button[data-test*="increase" i], button[data-test*="plus" i], button[aria-label*="increase" i], button[aria-label*="add one" i]',
  // Link to the product inside a tile / title text
  tileTitle: 'h2, h3, [data-test*="title" i], [class*="title" i], a[href*="/products/"]',
  // Product page: add button (used when products.json pins a URL)
  pageAddCss: 'main button[data-test*="add" i], main button[aria-label*="add" i]',
  pageTitle: 'h1',
};

// ------------------------------- CLI ---------------------------------------
const args = process.argv.slice(2);
const flags = new Set(args.filter(a => a.startsWith('--')));
const positional = args.filter(a => !a.startsWith('--'));
const SLOW = flags.has('--slow');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const pause = (min = 1000, max = 2000) => sleep((min + Math.random() * (max - min)) * (SLOW ? 2 : 1));

function help() {
  console.log(`Food Planner Ocado helper v${VERSION}

Usage:
  node basket.mjs                 Ask for a basket code or basket.json path
  node basket.mjs <code|file>     Add that basket to your Ocado trolley
  node basket.mjs --home          Wait for baskets sent from your phone (anywhere), via an encrypted relay
                  --new-pairing   (with --home) make a new pairing link; the old one stops working
  node basket.mjs --serve         Listen on http://${HOST}:${PORT} for baskets from the app
  Options: --dry-run  (decode and list only, no browser)
           --slow     (extra waiting, for slow connections)
           --help

Env: FP_SEARCH_URL (search URL template with {q}), FP_ALLOWED_ORIGINS (comma list)`);
}

function loadProducts() {
  try {
    const p = JSON.parse(fs.readFileSync(path.join(HERE, 'products.json'), 'utf8'));
    const m = {};
    for (const [k, v] of Object.entries(p)) if (!k.startsWith('_') && typeof v === 'string') m[k.trim().toLowerCase()] = v;
    return m;
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn('! Could not read products.json:', e.message);
    return {};
  }
}

function readBasketFromArg(arg) {
  const t = arg.trim();
  if (!t.startsWith('FP1.') && !t.startsWith('{') && fs.existsSync(t)) return parseBasketInput(fs.readFileSync(t, 'utf8'));
  return parseBasketInput(t);
}

function ask(q) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(res => rl.question(q, a => { rl.close(); res(a); }));
}

function printItems(b) {
  console.log(`Basket${b.week ? ' for week ' + b.week : ''}: ${b.items.length} items`);
  b.items.forEach((it, i) => console.log(`  ${i + 1}. ${it.name} x${it.packs}  (search: "${it.search}")`));
}

// ------------------------------ Browser ------------------------------------
let context = null;
let busy = false;

async function getContext() {
  if (context) { try { context.pages(); return context; } catch { context = null; } }
  let chromium;
  try { ({ chromium } = await import('playwright')); }
  catch { throw new Error('Playwright is not installed. Run "npm install" inside the ocado-helper folder.'); }
  context = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false,
    viewport: null,
    args: ['--start-maximized'],
  });
  context.on('close', () => { context = null; });
  return context;
}

async function dismissCookies(page) {
  try {
    const btn = page.getByRole('button', { name: SELECTORS.cookieAccept }).first();
    if (await btn.isVisible({ timeout: 3000 })) await btn.click({ timeout: 3000 });
  } catch { /* no banner - fine */ }
}

async function loginState(page) {
  try {
    const signIn = page.getByRole('link', { name: SELECTORS.signIn }).or(page.getByRole('button', { name: SELECTORS.signIn })).first();
    if (await signIn.isVisible({ timeout: 2500 })) return 'out';
  } catch {}
  try {
    const acct = page.getByRole('link', { name: SELECTORS.account }).or(page.getByRole('button', { name: SELECTORS.account })).first();
    if (await acct.isVisible({ timeout: 2500 })) return 'in';
  } catch {}
  return 'unknown';
}

async function ensureLoggedIn(page, serveMode, onLogin) {
  await page.goto(HOME_URL, { waitUntil: 'domcontentloaded' });
  await dismissCookies(page);
  await page.waitForTimeout(1500);
  let st = await loginState(page);
  if (st === 'out') {
    console.log('\n>>> You are not logged in to Ocado.');
    console.log('>>> Please log in yourself in the browser window (the helper never sees your details).');
    if (serveMode) {
      try { onLogin?.(); } catch {}
      console.log('>>> Waiting up to 10 minutes for you to log in...');
      const end = Date.now() + 10 * 60 * 1000;
      // Check in a separate tab so we never navigate away from the page you are typing into.
      while (Date.now() < end) {
        await sleep(3000);
        const probe = await page.context().newPage();
        try {
          await probe.goto(HOME_URL, { waitUntil: 'domcontentloaded' });
          st = await loginState(probe);
        } catch {} finally { await probe.close().catch(() => {}); }
        if (st !== 'out') break;
      }
      if (st === 'out') throw new Error('Timed out waiting for Ocado login');
    } else {
      await ask('>>> When you are logged in, press Enter here to continue... ');
    }
    console.log('Continuing.');
  } else if (st === 'unknown') {
    console.log('(Could not tell if you are logged in; carrying on. If items fail to add, log in and run again.)');
  }
}

async function firstText(loc) {
  try { const t = await loc.first().innerText({ timeout: 2000 }); return t.trim().split('\n')[0].slice(0, 120); } catch { return ''; }
}

async function clickIncrease(scope, page) {
  const btn = scope.getByRole('button', { name: SELECTORS.increaseButton }).first()
    .or(scope.locator(SELECTORS.increaseCss).first());
  await btn.click({ timeout: 4000 });
}

async function setQuantity(scope, page, packs) {
  for (let i = 1; i < packs; i++) {
    await page.waitForTimeout(SLOW ? 1200 : 600);
    try { await clickIncrease(scope, page); }
    catch {
      // some tiles just have "Add" again
      await scope.getByRole('button', { name: SELECTORS.addButton }).first().click({ timeout: 3000 });
    }
  }
}

async function addViaPinned(page, url, item) {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(SLOW ? 3000 : 1500);
  const scope = page.locator('main').first();
  const add = page.getByRole('main').getByRole('button', { name: SELECTORS.addButton }).first()
    .or(page.locator(SELECTORS.pageAddCss).first());
  await add.click({ timeout: 8000 });
  const title = await firstText(page.locator(SELECTORS.pageTitle));
  await setQuantity(page, page, item.packs);
  return title;
}

async function addViaSearch(page, item) {
  const url = SEARCH_URL.replace('{q}', encodeURIComponent(item.search));
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(SLOW ? 3500 : 2000);
  const tiles = page.locator(SELECTORS.productTile);
  try { await tiles.first().waitFor({ timeout: 10000 }); } catch { return null; }
  const count = Math.min(await tiles.count(), 12);
  for (let i = 0; i < count; i++) {
    const tile = tiles.nth(i);
    const add = tile.getByRole('button', { name: SELECTORS.addButton }).first()
      .or(tile.locator(SELECTORS.addCss).first());
    try {
      if (!(await add.isVisible({ timeout: 800 })) || !(await add.isEnabled())) continue;
      const title = await firstText(tile.locator(SELECTORS.tileTitle));
      await add.click({ timeout: 5000 });
      await setQuantity(tile, page, item.packs);
      return title || item.search;
    } catch { continue; }
  }
  return null;
}

function withTimeout(p, ms, label) {
  let t;
  return Promise.race([p, new Promise((_, rej) => { t = setTimeout(() => rej(new Error('Timed out: ' + label)), ms); })]).finally(() => clearTimeout(t));
}

async function runBasket(basket, opts = false) {
  const { serveMode = false, onProgress, onLogin } = typeof opts === 'object' ? opts : { serveMode: opts };
  if (busy) throw new Error('Another basket is already being added');
  busy = true;
  try {
    const products = loadProducts();
    const ctx = await getContext();
    const page = ctx.pages()[0] || await ctx.newPage();
    await ensureLoggedIn(page, serveMode, onLogin);
    const result = { added: [], notFound: [], failed: [] };
    const total = basket.items.length;
    for (let i = 0; i < total; i++) {
      const item = basket.items[i];
      const tag = `${i + 1}/${total} ${item.name}`;
      try {
        const pinned = products[item.search.toLowerCase()] || products[item.name.toLowerCase()];
        const title = await withTimeout(pinned ? addViaPinned(page, pinned, item) : addViaSearch(page, item), ITEM_TIMEOUT_MS, item.name);
        if (title) {
          console.log(`✓ ${tag} -> ${title} x${item.packs}`);
          result.added.push({ name: item.name, product: title, packs: item.packs });
        } else {
          console.log(`✗ Not found: ${tag}`);
          result.notFound.push(item.name);
        }
      } catch (e) {
        console.log(`✗ Failed: ${tag} (${e.message.split('\n')[0]})`);
        result.failed.push({ name: item.name, error: e.message.split('\n')[0] });
      }
      try { onProgress?.(i + 1, total); } catch {}
      await pause();
    }
    console.log(`\nSummary: ${result.added.length} added, ${result.notFound.length} not found, ${result.failed.length} failed.`);
    if (result.notFound.length) console.log('Not found: ' + result.notFound.join(', '));
    if (result.failed.length) console.log('Failed: ' + result.failed.map(f => f.name).join(', '));
    try { fs.writeFileSync(path.join(HERE, 'last-run.json'), JSON.stringify({ finished: new Date().toISOString(), week: basket.week, ...result }, null, 2)); } catch {}
    console.log('Review your trolley in the open window and check out yourself.');
    return result;
  } finally { busy = false; }
}

// ------------------------------ Server -------------------------------------
const PAGE = `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<title>Food Planner Ocado helper</title><body style="font-family:system-ui;max-width:640px;margin:2rem auto;padding:0 1rem">
<h1>Food Planner Ocado helper</h1><p>Paste a basket code (starts with <code>FP1.</code>) and press the button.</p>
<textarea id=c rows=6 style="width:100%"></textarea><p><button id=b>Add to my Ocado trolley</button></p><pre id=o></pre>
<script>b.onclick=async()=>{o.textContent='Sending...';try{const r=await fetch('/basket',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:c.value.trim()})});const j=await r.json();o.textContent=j.ok?'Started: '+j.count+' items. Watch the Ocado window.':'Error: '+j.error}catch(e){o.textContent='Error: '+e}}</script>`;

function startServer({ alongsideHome = false } = {}) {
  const MAX_BODY = 1024 * 1024;
  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    const send = (code, body, type = 'application/json') => {
      res.writeHead(code, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(type === 'application/json' ? JSON.stringify(body) : body);
    };
    if (!isHostAllowed(req.headers.host)) return send(403, { ok: false, error: 'Bad host' });
    if (origin) {
      if (!isOriginAllowed(origin, allowedOrigins())) return send(403, { ok: false, error: 'Origin not allowed' });
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
    }
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', req.headers['access-control-request-headers'] || 'Content-Type');
      res.setHeader('Access-Control-Max-Age', '600');
      res.writeHead(204); return res.end();
    }
    const url = new URL(req.url, `http://${HOST}:${PORT}`);
    try {
      if (req.method === 'GET' && url.pathname === '/') return send(200, PAGE, 'text/html');
      if (req.method === 'GET' && url.pathname === '/ping') return send(200, { ok: true, app: 'food-planner-ocado-helper', version: VERSION });
      if (req.method === 'GET' && url.pathname === '/fetch') {
        const target = url.searchParams.get('url') || '';
        let u; try { u = new URL(target); } catch { return send(400, { ok: false, error: 'Bad url' }); }
        if (!/^https?:$/.test(u.protocol)) return send(400, { ok: false, error: 'Only http/https' });
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), 15000);
        try {
          const r = await fetch(u, { signal: ctl.signal, redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 (compatible; FoodPlannerHelper)', Accept: 'text/html,*/*' } });
          const reader = r.body.getReader(); const chunks = []; let size = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.length;
            if (size > 5 * 1024 * 1024) { ctl.abort(); return send(413, { ok: false, error: 'Page too large' }); }
            chunks.push(value);
          }
          return send(200, Buffer.concat(chunks).toString('utf8'), 'text/html');
        } finally { clearTimeout(timer); }
      }
      if (req.method === 'POST' && url.pathname === '/basket') {
        let size = 0; const chunks = [];
        for await (const ch of req) { size += ch.length; if (size > MAX_BODY) return send(413, { ok: false, error: 'Body too large' }); chunks.push(ch); }
        let body; try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return send(400, { ok: false, error: 'Invalid JSON' }); }
        let basket;
        try { basket = parseBasketInput(body && typeof body.code === 'string' ? body.code : body); }
        catch (e) { return send(400, { ok: false, error: e.message }); }
        if (busy) return send(409, { ok: false, error: 'Helper is busy with another basket' });
        send(200, { ok: true, count: basket.items.length });
        console.log(`\nReceived basket with ${basket.items.length} items.`);
        runBasket(basket, true).catch(e => console.error('Run failed:', e.message));
        return;
      }
      send(404, { ok: false, error: 'Not found' });
    } catch (e) {
      if (!res.headersSent) send(500, { ok: false, error: e.name === 'AbortError' ? 'Timed out' : e.message });
    }
  });
  server.on('error', e => {
    if (alongsideHome) console.log(`(The "Send to the helper on this computer" button is off: port ${PORT} is in use.)`);
    else { console.error(`Could not listen on ${HOST}:${PORT}: ${e.message}`); process.exit(1); }
  });
  server.listen(PORT, HOST, () => {
    if (alongsideHome) { console.log(`Also listening on http://${HOST}:${PORT} for the app on this computer.`); return; }
    console.log(`Food Planner Ocado helper listening on http://${HOST}:${PORT}`);
    console.log('Leave this window open, then press "Send to helper" in the app. Ctrl+C to stop.');
  });
}

// ------------------------------- main --------------------------------------
async function main() {
  if (flags.has('--help') || flags.has('-h')) return help();
  if (flags.has('--serve')) return startServer();
  if (flags.has('--home')) {
    const { startHome } = await import('./home.mjs');
    startServer({ alongsideHome: true });
    return startHome({ runBasket, renew: flags.has('--new-pairing') });
  }
  let arg = positional[0];
  if (!arg) arg = (await ask('Paste your basket code (FP1...) or the path to basket.json: ')).trim().replace(/^["']|["']$/g, '');
  const basket = readBasketFromArg(arg);
  printItems(basket);
  if (flags.has('--dry-run')) return console.log('\nDry run - no browser opened.');
  await runBasket(basket, false);
  if (context) {
    console.log('(Close the browser window when you are finished.)');
    await new Promise(res => context.on('close', res));
  }
}

main().catch(e => { console.error('Error: ' + e.message); process.exit(1); });
