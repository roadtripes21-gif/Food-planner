// "Home" mode: wait for baskets sent from the phone, wherever it is, and add them to the
// Ocado trolley on this computer. Baskets arrive through a public piping server and progress goes
// back through a public ntfy relay; both only ever see messages that are end-to-end
// encrypted with a key that only this computer and your paired phone know.
// This computer only makes outgoing connections; it opens no ports.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { newPairingCode, parsePairingCode, publish, receiveInbox, seal, newId, DEFAULT_RELAY } from '../js/relay.js';
import { validateBasket } from './lib.mjs';
import { amountWarnings, brandWarnings } from './report.mjs';

const APP_URL = process.env.FP_APP_URL || 'https://roadtripes21-gif.github.io/Food-planner/';
const STATE_DIR = path.join(os.homedir(), '.food-planner-ocado');
const PAIR_FILE = path.join(STATE_DIR, 'pairing.json');
const SEEN_FILE = path.join(STATE_DIR, 'processed.json');
const MAX_AGE_MS = 6 * 60 * 60 * 1000; // ignore baskets older than 6 hours

function ensureDir() { fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 }); }

export function loadPairing({ renew = false, relay } = {}) {
  ensureDir();
  if (!renew) {
    try {
      const saved = JSON.parse(fs.readFileSync(PAIR_FILE, 'utf8'));
      return parsePairingCode(saved.code);
    } catch {}
  }
  const code = newPairingCode(relay || process.env.FP_RELAY || DEFAULT_RELAY);
  fs.writeFileSync(PAIR_FILE, JSON.stringify({ code, created: new Date().toISOString() }, null, 2), { mode: 0o600 });
  try { fs.chmodSync(PAIR_FILE, 0o600); } catch {}
  return parsePairingCode(code);
}

export function pairingLink(pairing) {
  return `${APP_URL}#/pair/${encodeURIComponent(pairing.code)}`;
}

function loadSeen() { try { return JSON.parse(fs.readFileSync(SEEN_FILE, 'utf8')); } catch { return []; } }
function saveSeen(list) { try { fs.writeFileSync(SEEN_FILE, JSON.stringify(list.slice(-200)), { mode: 0o600 }); } catch {} }

async function showPairing(pairing) {
  const link = pairingLink(pairing);
  console.log('\n──────────── Pair your phone (one time) ────────────');
  console.log('Scan this with your phone camera, or open the link on your phone:');
  try {
    const qr = (await import('qrcode-terminal')).default;
    await new Promise(res => qr.generate(link, { small: true }, q => { console.log(q); res(); }));
  } catch { /* qrcode-terminal not installed: the link is enough */ }
  console.log(link);
  console.log('Keep this link private: anyone with it can send items to your Ocado trolley');
  console.log('(they still can\'t see your account, check out or pay). Run with --new-pairing to replace it.');
  console.log('────────────────────────────────────────────────────\n');
}

/** What the phone is told at the end, shortened if needed to fit in one relay message. */
export async function doneMessage(pairing, total, r) {
  const dearer = brandWarnings(r);
  const msg = {
    total, added: r.added.length,
    notFound: r.notFound.slice(0, 30), failed: r.failed.map(f => f.name).slice(0, 30),
    notes: amountWarnings(r).slice(0, 30),
    dearer: dearer.map(d => d.text).slice(0, 30), dearerCount: dearer.length, dearerTotal: Math.round(dearer.reduce((s, d) => s + d.saving, 0) * 100) / 100,
    more: 0, // lines left out
  };
  for (;;) {
    try { await seal(pairing, { t: 'status', id: newId(), ref: newId(), ts: Date.now(), state: 'done', ...msg }); return msg; }
    catch (e) {
      const longest = msg.notes.length > msg.dearer.length ? msg.notes : msg.dearer;
      if (!longest.length) throw e;
      longest.pop(); msg.more++;
    }
  }
}

/**
 * runBasket(basket, { onLogin(), onPause(prompt), onProgress(done, total) }) -> { added, notFound, failed }
 */
export async function startHome({ runBasket, renew = false }) {
  const pairing = loadPairing({ renew });
  await showPairing(pairing);
  const seen = loadSeen();
  let busy = false;
  let lastErr = '';
  console.log(`Waiting for baskets from your phone… Leave this window open.`);

  const status = (ref, state, extra = {}) =>
    publish(pairing, { t: 'status', id: newId(), ref, ts: Date.now(), state, ...extra }).catch(e => console.warn('! Could not send status:', e.message));

  // let the phone know we're alive (it shows "computer online")
  await status(null, 'online');

  const handle = async m => {
    if (m.t === 'ping' && m.id && !seen.includes(m.id) && Date.now() - m.ts < 120000) {
      seen.push(m.id); saveSeen(seen);
      await status(m.id, 'pong', { busy });
      return;
    }
    if (m.t !== 'basket' || !m.id || seen.includes(m.id)) return;
    seen.push(m.id); saveSeen(seen);
    if (typeof m.ts !== 'number' || Date.now() - m.ts > MAX_AGE_MS) { console.log('Ignoring an old basket.'); return; }
    let basket;
    try { basket = validateBasket(m.basket); }
    catch (e) { await status(m.id, 'error', { error: 'Basket was not valid: ' + e.message }); return; }
    if (busy) { await status(m.id, 'error', { error: 'Still adding the previous basket. Try again in a few minutes.' }); return; }
    busy = true;
    console.log(`\n📱 Basket received from your phone: ${basket.items.length} items`);
    await status(m.id, 'received', { total: basket.items.length });
    let lastSent = 0;
    runBasket(basket, {
      onLogin: () => status(m.id, 'login', { total: basket.items.length }),
      onPause: prompt => status(m.id, 'paused', { prompt }),
      onProgress: (done, total) => {
        // a few updates only, to stay well inside the relay's free limits
        if (done - lastSent >= Math.max(5, Math.ceil(total / 4)) && done < total) { lastSent = done; status(m.id, 'progress', { done, total }); }
      },
    }).then(async r => status(m.id, 'done', await doneMessage(pairing, basket.items.length, r))).catch(e => {
      console.log('✗ ' + e.message);
      return status(m.id, 'error', { error: e.message });
    }).finally(() => { busy = false; console.log('\nWaiting for the next basket…'); });
  };

  // Keep one request waiting on the inbox; each message from the phone arrives on it.
  let backoff = 2000;
  for (;;) {
    try {
      const m = await receiveInbox(pairing);
      backoff = 2000;
      if (lastErr) { console.log('Relay connection is back.'); lastErr = ''; }
      if (m) await handle(m);
      continue;
    } catch (e) {
      if (e.message !== lastErr) { console.warn('! Relay problem (will keep trying):', e.message); lastErr = e.message; }
      backoff = Math.min(backoff * 2, 60000);
    }
    await new Promise(r => setTimeout(r, backoff));
  }
}
