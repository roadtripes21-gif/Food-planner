// Turn a shopping list into a basket for the Ocado helper, and send it.

export const OCADO_SEARCH = 'https://www.ocado.com/search?q=';

export function ocadoSearchUrl(term) {
  return OCADO_SEARCH + encodeURIComponent(term);
}

const FRESH = new Set(['Fruit & veg', 'Meat & poultry', 'Fish', 'Dairy & eggs', 'Bakery']);
const KEEPS_WEEKS = new Set(['butter', 'parmesan', 'eggs']);

const round2 = v => Math.round(v * 100) / 100;

// An amount in the units a shop sells in. Things counted in tiny parts (garlic cloves, slices
// of bread) become grams. `each` is what one weighs, so 5 onions can be matched to a 1kg bag.
function inShopUnits(amount, e) {
  if (e.whole) return { amount: round2(amount * (e.base === 'each' ? e.each : 1)), unit: 'g', each: e.whole };
  if (!['g', 'ml', 'each'].includes(e.base) || (e.base === 'each' && e.pack > 12)) return null;
  return { amount: round2(amount), unit: e.base, ...(e.each ? { each: e.each } : {}) };
}

// How much to buy, so the helper can work out packs for whichever size it picks.
// Packs you added yourself count as that many usual packs on top of what the recipes need.
function needOf(i) {
  if (!(i.amount > 0)) return null;
  if (i.known) return inShopUnits(i.amount + (i.extraPacks || 0) * i.entry.pack, i.entry);
  const [mult, unit] = { g: [1, 'g'], kg: [1000, 'g'], ml: [1, 'ml'], l: [1000, 'ml'], '': [1, 'each'] }[i.unit] || [];
  return unit ? { amount: round2(i.amount * mult), unit } : null;
}

/** The list without the items you ticked off, which is what gets sent. */
export function stillToBuy(list, ticked = []) {
  const items = list.items.filter(i => !ticked.includes(i.key));
  return { ...list, items, total: items.reduce((s, i) => s + (i.price || 0), 0), unpriced: items.filter(i => i.price == null).length };
}

// choosing: { brand, value, noOrganic, warnOver, items: { key: { brand?, noOrganic? } } }
// warnOver: say so when the brand costs this many % more than a similar product; 0 = never
export function basketFromList(list, week, choosing = {}) {
  const { brand = '', value = false, noOrganic = false, warnOver = 0, items: own = {} } = choosing;
  return {
    version: 1,
    app: 'food-planner',
    week,
    pick: { brand, value, noOrganic, warnOver },
    created: new Date().toISOString(),
    items: list.items.map(i => ({
      name: i.name.slice(0, 200),
      search: (i.search || i.name).slice(0, 200),
      packs: Math.min(20, Math.max(1, Math.round(i.packs || 1))),
      amount: i.display || '',
      recipes: i.recipes.slice(0, 10),
      ...(i.known && (!FRESH.has(i.aisle) || KEEPS_WEEKS.has(i.key)) ? { keeps: true } : {}), // leftovers matter less
      ...(needOf(i) ? { need: needOf(i) } : i.known && inShopUnits(i.entry.pack, i.entry) ? { usual: inShopUnits(i.entry.pack, i.entry) } : {}),
      ...(own[i.key] ? { pick: own[i.key] } : {}),
    })),
  };
}

function toB64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// "FP1." + base64url(deflate-raw(JSON))
export async function encodeBasket(basket) {
  const json = new TextEncoder().encode(JSON.stringify(basket));
  if (typeof CompressionStream === 'undefined') throw new Error('This browser cannot make basket codes. Use "Download basket file" instead.');
  const stream = new Blob([json]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  const buf = new Uint8Array(await new Response(stream).arrayBuffer());
  return 'FP1.' + toB64Url(buf);
}

export async function pingHelper(base) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 1500);
  try {
    const r = await fetch(base.replace(/\/$/, '') + '/ping', { signal: ctrl.signal });
    const j = await r.json();
    return j && j.ok === true;
  } catch { return false; }
  finally { clearTimeout(t); }
}

export async function sendToHelper(base, basket) {
  const r = await fetch(base.replace(/\/$/, '') + '/basket', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(basket),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Helper replied ${r.status}`);
  return j;
}

export function listAsText(list, title) {
  const lines = [title, ''];
  let aisle = '';
  for (const i of list.items) {
    if (i.aisle !== aisle) { aisle = i.aisle; lines.push('', aisle.toUpperCase()); }
    lines.push(`☐ ${i.name}${i.display ? ' — ' + i.display : ''}${i.packs > 1 ? ` (${i.packs} packs)` : ''}`);
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n');
}
