// Pure helpers (no playwright import) so they can be unit-tested.
import zlib from 'node:zlib';

export const VERSION = '1.8.0';
export const DEFAULT_ORIGIN = 'https://roadtripes21-gif.github.io';
export const MAX_ITEMS = 200;
export const MAX_STR = 200;

/** Decode "FP1.<base64url(deflate-raw(JSON))>" into an object. Throws on failure. */
export function decodeBasketCode(code) {
  const c = String(code || '').trim().replace(/\s+/g, '');
  if (!c.startsWith('FP1.')) throw new Error('Not a basket code (should start with FP1.)');
  let json;
  try {
    const buf = Buffer.from(c.slice(4).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    json = zlib.inflateRawSync(buf, { maxOutputLength: 2 * 1024 * 1024 }).toString('utf8');
  } catch {
    throw new Error('Basket code is damaged or incomplete');
  }
  try { return JSON.parse(json); } catch { throw new Error('Basket code did not contain valid JSON'); }
}

/** How to choose a product: the basket's rules, with an item's own on top. Unknown or odd values are dropped. */
function cleanPick(p, defaults) {
  if (!p || typeof p !== 'object') return defaults;
  const out = { ...defaults };
  if (typeof p.brand === 'string') out.brand = p.brand.trim().slice(0, 60);
  for (const k of ['value', 'noOrganic']) if (typeof p[k] === 'boolean') out[k] = p[k];
  if (Number.isFinite(p.warnOver) && p.warnOver >= 0) out.warnOver = p.warnOver;
  return out;
}

/** An amount to buy: { amount, unit, each? } where `each` is the grams of one. Null if it isn't usable. */
function cleanAmount(a) {
  if (!a || typeof a !== 'object' || !Number.isFinite(a.amount) || a.amount <= 0 || !['g', 'ml', 'each'].includes(a.unit)) return null;
  return { amount: a.amount, unit: a.unit, ...(Number.isFinite(a.each) && a.each > 0 ? { each: a.each } : {}) };
}

/** Strict validation. Returns a cleaned basket or throws Error with a helpful message. */
export function validateBasket(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new Error('Basket must be an object');
  if (b.version !== 1) throw new Error('Unsupported basket version (expected 1)');
  if (!Array.isArray(b.items)) throw new Error('items must be an array');
  if (b.items.length > MAX_ITEMS) throw new Error(`Too many items (max ${MAX_ITEMS})`);
  const defaults = cleanPick(b.pick);
  const items = b.items.map((it, i) => {
    const n = i + 1;
    if (!it || typeof it !== 'object') throw new Error(`Item ${n} is not an object`);
    for (const k of ['name', 'search']) {
      if (typeof it[k] !== 'string' || !it[k].trim()) throw new Error(`Item ${n}: ${k} must be a non-empty string`);
      if (it[k].length > MAX_STR) throw new Error(`Item ${n}: ${k} is too long (max ${MAX_STR})`);
    }
    if (!Number.isInteger(it.packs) || it.packs < 1 || it.packs > 20) throw new Error(`Item ${n}: packs must be a whole number 1-20`);
    const out = { name: it.name.trim(), search: it.search.trim(), packs: it.packs };
    if (typeof it.amount === 'string') out.amount = it.amount.slice(0, MAX_STR);
    if (it.keeps === true) out.keeps = true;
    const pick = cleanPick(it.pick, defaults);
    if (pick) out.pick = pick;
    for (const k of ['need', 'usual']) { const a = cleanAmount(it[k]); if (a) out[k] = a; }
    return out;
  });
  return { version: 1, week: typeof b.week === 'string' ? b.week.slice(0, 40) : undefined, items };
}

/** Accepts a code, JSON text, or object; returns validated basket. */
export function parseBasketInput(input) {
  if (typeof input === 'string') {
    const t = input.trim();
    return validateBasket(t.startsWith('{') ? JSON.parse(t) : decodeBasketCode(t));
  }
  return validateBasket(input);
}

export function allowedOrigins(env = process.env) {
  const extra = (env.FP_ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  return [DEFAULT_ORIGIN, ...extra];
}

/** Is this Origin header value allowed? (missing Origin is handled by the caller) */
export function isOriginAllowed(origin, list = allowedOrigins()) {
  if (typeof origin !== 'string' || !origin) return false;
  if (list.includes(origin)) return true;
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(origin);
}

/** Host header must be local (blocks DNS-rebinding). */
export function isHostAllowed(host) {
  return /^(127\.0\.0\.1|localhost)(:\d{1,5})?$/.test(String(host || ''));
}
