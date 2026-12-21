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
import { ensureLoggedIn, addViaSearch, addViaPinned } from './ocado.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROFILE_DIR = path.join(os.homedir(), '.food-planner-ocado-profile');
const PORT = 4747;
const HOST = '127.0.0.1';
const SEARCH_URL = process.env.FP_SEARCH_URL || 'https://www.ocado.com/search?q={q}';
const HOME_URL = 'https://www.ocado.com/';
const ITEM_TIMEOUT_MS = 45000;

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

function withTimeout(p, ms, label) {
  let t;
  return Promise.race([p, new Promise((_, rej) => { t = setTimeout(() => rej(new Error('Timed out: ' + label)), ms); })]).finally(() => clearTimeout(t));
}

async function runBasket(basket, opts = {}) {
  const { onProgress, onLogin } = opts;
  if (busy) throw new Error('Another basket is already being added');
  busy = true;
  try {
    const products = loadProducts();
    const ctx = await getContext();
    const page = await ensureLoggedIn(ctx.pages()[0] || await ctx.newPage(), { baseUrl: HOME_URL, onLogin });
    const result = { added: [], notFound: [], failed: [] };
    const total = basket.items.length;
    for (let i = 0; i < total; i++) {
      const item = basket.items[i];
      const tag = `${i + 1}/${total} ${item.name}`;
      try {
        const pinned = products[item.search.toLowerCase()] || products[item.name.toLowerCase()];
        const got = await withTimeout(pinned ? addViaPinned(page, pinned, item, { slow: SLOW }) : addViaSearch(page, item, { searchUrl: SEARCH_URL, slow: SLOW }), ITEM_TIMEOUT_MS, item.name);
        if (got) {
          console.log(`✓ ${tag} -> ${got.title} x${got.packs}${got.packs < item.packs ? ` (Ocado would not allow all ${item.packs})` : ''}`);
          result.added.push({ name: item.name, product: got.title, packs: got.packs, wanted: item.packs });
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
        runBasket(basket).catch(e => console.error('Run failed:', e.message));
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
  await runBasket(basket);
  if (context) {
    console.log('(Close the browser window when you are finished.)');
    await new Promise(res => context.on('close', res));
  }
}

main().catch(e => { console.error('Error: ' + e.message); process.exit(1); });
