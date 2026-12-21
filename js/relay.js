// End-to-end encrypted messages between the phone and the helper on Ed's home computer,
// passed through a public ntfy relay (https://ntfy.sh by default). The relay only ever sees
// ciphertext; the key lives in the pairing code, which travels phone <- computer in a link
// fragment (never sent to any server). Runs in browsers and in Node 18+.

export const DEFAULT_RELAY = 'https://ntfy.sh';
// ntfy.sh refuses messages published from web pages, so the phone sends baskets in through a
// piping server instead (https://github.com/nwtgck/piping-server): the helper keeps a request
// waiting on a secret path and the phone's message streams straight to it. Replies (status)
// still go out through ntfy, which web pages can read.
export const DEFAULT_INBOX = 'https://ppng.io';
const PAIR_PREFIX = 'FPP1.';
const MSG_PREFIX = 'FPE1.';
export const MAX_MESSAGE = 4000; // ntfy turns larger bodies into attachments

const subtle = () => globalThis.crypto.subtle;

export function b64url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64url(s) {
  const bin = atob(String(s).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function pipe(bytes, stream) {
  const s = new Blob([bytes]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(s).arrayBuffer());
}

// ---------- pairing ----------
// Pairing code = FPP1. + base64url(16-byte topic id || 32-byte AES key) [+ "@" + relay url]
export function newPairingCode(relay = DEFAULT_RELAY) {
  const raw = globalThis.crypto.getRandomValues(new Uint8Array(48));
  return PAIR_PREFIX + b64url(raw) + (relay && relay !== DEFAULT_RELAY ? '@' + relay : '');
}

export function parsePairingCode(code) {
  const c = String(code || '').trim();
  if (!c.startsWith(PAIR_PREFIX)) throw new Error('That is not a pairing code (it should start with FPP1.)');
  const [body, relay] = c.slice(PAIR_PREFIX.length).split('@');
  let raw;
  try { raw = unb64url(body); } catch { throw new Error('Pairing code is damaged'); }
  if (raw.length !== 48) throw new Error('Pairing code is incomplete');
  const r = relay || DEFAULT_RELAY;
  if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(r) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(r)) throw new Error('Pairing code has a bad relay address');
  return { topic: 'fp-' + b64url(raw.slice(0, 16)), keyBytes: raw.slice(16), relay: r, inbox: r.startsWith('http://') ? r : DEFAULT_INBOX, code: c };
}

async function importKey(keyBytes) {
  return subtle().importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

// ---------- messages ----------
// payload: { t: 'basket' | 'status', id, ts, ...data }
export async function seal(pairing, payload, { limit = true } = {}) {
  const json = new TextEncoder().encode(JSON.stringify(payload));
  const packed = await pipe(json, new CompressionStream('deflate-raw'));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await importKey(pairing.keyBytes);
  const aad = new TextEncoder().encode(pairing.topic);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, packed));
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv); out.set(ct, iv.length);
  const msg = MSG_PREFIX + b64url(out);
  if (limit && msg.length > MAX_MESSAGE) throw new Error('This basket is too big to send in one go. Try removing a few items.');
  return msg;
}

// Returns the payload, or null if the message isn't ours / fails authentication.
export async function open(pairing, text) {
  if (typeof text !== 'string' || !text.startsWith(MSG_PREFIX)) return null;
  try {
    const raw = unb64url(text.slice(MSG_PREFIX.length));
    const key = await importKey(pairing.keyBytes);
    const aad = new TextEncoder().encode(pairing.topic);
    const packed = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12), additionalData: aad }, key, raw.slice(12)));
    const json = await pipe(packed, new DecompressionStream('deflate-raw'));
    if (json.length > 2 * 1024 * 1024) return null;
    return JSON.parse(new TextDecoder().decode(json));
  } catch { return null; }
}

export function inboxUrl(pairing) {
  return `${pairing.inbox || DEFAULT_INBOX}/${pairing.topic}-in`;
}

// Phone -> helper. Resolves once the helper has received it; rejects with code 'offline' if
// no helper picks it up within timeoutMs.
export async function sendToInbox(pairing, payload, { timeoutMs = 20000, fetchImpl = fetch } = {}) {
  const body = await seal(pairing, payload, { limit: false });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetchImpl(inboxUrl(pairing), { method: 'POST', body, signal: ctrl.signal });
    await r.text();
    if (!r.ok) throw new Error(`Relay replied ${r.status}`);
    return true;
  } catch (e) {
    if (ctrl.signal.aborted) { const err = new Error('Your computer did not answer'); err.code = 'offline'; throw err; }
    throw e;
  } finally { clearTimeout(timer); }
}

// Helper side: wait for the next message on the inbox. Returns the decrypted payload, or null.
export async function receiveInbox(pairing, { signal, fetchImpl = fetch } = {}) {
  const r = await fetchImpl(inboxUrl(pairing), { signal });
  const text = await r.text();
  if (!r.ok) throw new Error(`Relay replied ${r.status}: ${text.slice(0, 80)}`);
  if (text.length > 4 * 1024 * 1024) return null;
  return open(pairing, text.trim());
}

export function newId() { return b64url(globalThis.crypto.getRandomValues(new Uint8Array(9))); }

// ---------- transport (ntfy) ----------
export async function publish(pairing, payload, fetchImpl = fetch) {
  const body = await seal(pairing, payload);
  for (let attempt = 0; ; attempt++) {
    const r = await fetchImpl(`${pairing.relay}/${pairing.topic}`, { method: 'POST', body });
    if (r.ok) return true;
    // 429 = relay busy / rate limited: wait and retry a couple of times
    if ((r.status === 429 || r.status >= 500) && attempt < 3) { await new Promise(res => setTimeout(res, 2000 * (attempt + 1) ** 2)); continue; }
    throw new Error(r.status === 429 ? 'The relay is busy right now. Try again in a minute' : `Relay replied ${r.status}`);
  }
}

// Fetch cached messages since `since` (unix seconds, or a message id, or e.g. "6h"); returns decrypted payloads.
export async function poll(pairing, since, fetchImpl = fetch) {
  const r = await fetchImpl(`${pairing.relay}/${pairing.topic}/json?poll=1&since=${encodeURIComponent(since)}`);
  if (!r.ok) throw new Error(`Relay replied ${r.status}`);
  const text = await r.text();
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let ev;
    try { ev = JSON.parse(line); } catch { continue; }
    if (ev.event !== 'message') continue;
    const p = await open(pairing, ev.message);
    if (p) out.push({ ...p, _msgId: ev.id, _time: ev.time });
  }
  return out;
}

// Open one long-lived streaming connection (ntfy counts it as a single request, which keeps us
// well inside its free rate limits). Calls onPayload for each message we can decrypt.
// Resolves when the stream ends; rejects on network errors. Abort with opts.signal.
export async function subscribe(pairing, since, onPayload, { signal, fetchImpl = fetch } = {}) {
  const r = await fetchImpl(`${pairing.relay}/${pairing.topic}/json?since=${encodeURIComponent(since)}`, { signal });
  if (!r.ok) throw new Error(`Relay replied ${r.status}`);
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
      if (!line.trim()) continue;
      let ev;
      try { ev = JSON.parse(line); } catch { continue; }
      if (ev.event !== 'message') continue;
      const p = await open(pairing, ev.message);
      if (p) await onPayload({ ...p, _msgId: ev.id, _time: ev.time });
    }
  }
}
