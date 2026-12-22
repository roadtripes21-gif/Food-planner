// Pure ingredient logic: parse, match to the catalogue, scale, merge, price.
// No DOM access here so it can be unit-tested with node:test.

export const UNITS = ['g', 'kg', 'ml', 'l', 'tsp', 'tbsp', '', 'clove', 'tin', 'pinch', 'bunch', 'pack'];

const UNIT_WORDS = {
  g: 'g', gram: 'g', grams: 'g', gr: 'g', grm: 'g',
  kg: 'kg', kilo: 'kg', kilos: 'kg', kilogram: 'kg', kilograms: 'kg',
  ml: 'ml', millilitre: 'ml', millilitres: 'ml', milliliter: 'ml', milliliters: 'ml',
  l: 'l', litre: 'l', litres: 'l', liter: 'l', liters: 'l', ltr: 'l',
  tsp: 'tsp', teaspoon: 'tsp', teaspoons: 'tsp', tsps: 'tsp',
  tbsp: 'tbsp', tablespoon: 'tbsp', tablespoons: 'tbsp', tbsps: 'tbsp', tbs: 'tbsp', tbl: 'tbsp',
  clove: 'clove', cloves: 'clove',
  tin: 'tin', tins: 'tin', can: 'tin', cans: 'tin',
  pinch: 'pinch', pinches: 'pinch',
  bunch: 'bunch', bunches: 'bunch', handful: 'bunch', handfuls: 'bunch',
  pack: 'pack', packs: 'pack', packet: 'pack', packets: 'pack', pkt: 'pack', bag: 'pack', bags: 'pack',
  oz: 'oz', ounce: 'oz', ounces: 'oz', lb: 'lb', lbs: 'lb', pound: 'lb', pounds: 'lb',
  cup: 'cup', cups: 'cup',
};
const EXTRA_UNIT_TO_BASE = { oz: ['g', 28.35], lb: ['g', 453.6], cup: ['ml', 240] };

const FRACTIONS = { '½': 0.5, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 0.25, '¾': 0.75, '⅕': 0.2, '⅛': 0.125, '⅜': 0.375, '⅝': 0.625, '⅞': 0.875 };

// Words that describe an ingredient but are not part of its identity.
const NOISE = new Set(['fresh', 'large', 'small', 'medium', 'big', 'ripe', 'free', 'range', 'free-range',
  'organic', 'chopped', 'finely', 'roughly', 'diced', 'sliced', 'thinly', 'thickly', 'grated', 'crushed',
  'minced', 'peeled', 'deseeded', 'trimmed', 'halved', 'quartered', 'shredded', 'boneless', 'skinless',
  'good', 'quality', 'of', 'a', 'an', 'the', 'about', 'approx', 'heaped', 'level', 'rounded', 'x',
  'extra', 'plus', 'optional', 'to', 'serve', 'taste', 'some', 'few', 'pieces', 'piece', 'whole',
  'british', 'unwaxed', 'cooked', 'raw', 'frozen', 'tinned', 'canned', 'dried', 'ground']);

export function norm(s) {
  return String(s || '').toLowerCase()
    .replace(/[’']/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

function singular(w) {
  if (w.length <= 3) return w;
  if (w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.endsWith('oes')) return w.slice(0, -2);
  if (/(ches|shes|sses|xes)$/.test(w)) return w.slice(0, -2);
  if (w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}
const singularPhrase = s => s.split(' ').map(singular).join(' ');

// ---------- catalogue index ----------
const indexCache = new WeakMap();
export function buildIndex(catalogue) {
  if (indexCache.has(catalogue)) return indexCache.get(catalogue);
  const exact = new Map();
  const add = (name, key) => {
    const n = norm(name);
    if (!n) return;
    if (!exact.has(n)) exact.set(n, key);
    const s = singularPhrase(n);
    if (!exact.has(s)) exact.set(s, key);
  };
  for (const [key, e] of Object.entries(catalogue)) add(key, key);
  for (const [key, e] of Object.entries(catalogue)) for (const a of e.aliases || []) add(a, key);
  // longest phrases first for "contains" matching
  const phrases = [...exact.keys()].sort((a, b) => b.length - a.length);
  const idx = { exact, phrases };
  indexCache.set(catalogue, idx);
  return idx;
}

// Find the catalogue key for a free-text ingredient name, or null.
export function matchIngredient(name, catalogue) {
  if (!name) return null;
  if (catalogue[name]) return name;
  const idx = buildIndex(catalogue);
  const n = norm(name);
  if (idx.exact.has(n)) return idx.exact.get(n);
  const s = singularPhrase(n);
  if (idx.exact.has(s)) return idx.exact.get(s);
  const cleaned = n.split(' ').filter(w => !NOISE.has(w)).join(' ');
  if (idx.exact.has(cleaned)) return idx.exact.get(cleaned);
  const cs = singularPhrase(cleaned);
  if (idx.exact.has(cs)) return idx.exact.get(cs);
  // longest catalogue phrase contained as whole words
  const hay = ` ${cs} `;
  const hay2 = ` ${n} `;
  for (const p of idx.phrases) {
    if (p.length < 3) continue;
    if (hay.includes(` ${p} `) || hay2.includes(` ${p} `)) return idx.exact.get(p);
  }
  return null;
}

// ---------- parsing free text ----------
function parseNumber(str) {
  str = str.trim();
  let m;
  if ((m = str.match(/^(\d+)\s*([½⅓⅔¼¾⅕⅛⅜⅝⅞])$/))) return +m[1] + FRACTIONS[m[2]];
  if (FRACTIONS[str] != null) return FRACTIONS[str];
  if ((m = str.match(/^(\d+)\s+(\d+)\/(\d+)$/))) return +m[1] + m[2] / m[3];
  if ((m = str.match(/^(\d+)\/(\d+)$/))) return m[1] / m[2];
  const v = parseFloat(str.replace(',', '.'));
  return Number.isFinite(v) ? v : null;
}

const NUM = String.raw`(?:\d+\s*[½⅓⅔¼¾⅕⅛⅜⅝⅞]|\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:[.,]\d+)?|[½⅓⅔¼¾⅕⅛⅜⅝⅞])`;
const LEAD_RE = new RegExp(String.raw`^(${NUM})(?:\s*(?:-|–|to)\s*(${NUM}))?\s*`);

// "2 tbsp olive oil, plus extra" -> { q: 2, u: 'tbsp', n: 'olive oil', prep: 'plus extra' }
export function parseLine(raw) {
  let text = String(raw || '').replace(/\s+/g, ' ').trim();
  text = text.replace(/^[-•*·▢☐]\s*/, '');
  const out = { q: null, u: '', n: '', prep: '', raw: String(raw || '').trim() };
  if (!text) return out;

  // "1 x 400g tin chopped tomatoes" / "2 x 200g packs"
  let m = text.match(new RegExp(String.raw`^(${NUM})\s*x\s*(${NUM})\s*(g|kg|ml|l)\b\s*(tins?|cans?|packs?|packets?|bags?|jars?|tubs?)?\s*`, 'i'));
  if (m) {
    const count = parseNumber(m[1]);
    const size = parseNumber(m[2]);
    out.q = count * size;
    out.u = m[3].toLowerCase();
    text = text.slice(m[0].length);
  } else if ((m = text.match(LEAD_RE))) {
    const a = parseNumber(m[1]);
    const b = m[2] ? parseNumber(m[2]) : null;
    out.q = b != null ? Math.max(a, b) : a;
    text = text.slice(m[0].length);
    // "400g tin of tomatoes" handled: unit directly after number
    const um = text.match(/^([a-zA-Z]+)\.?\b\s*/);
    if (um && UNIT_WORDS[um[1].toLowerCase()]) {
      out.u = UNIT_WORDS[um[1].toLowerCase()];
      text = text.slice(um[0].length);
      // "400g tin chopped tomatoes" -> treat as grams
      const tm = text.match(/^(tins?|cans?|packs?|packets?|jars?|tubs?|bags?)\b\s*/i);
      if (tm && ['g', 'kg', 'ml', 'l'].includes(out.u)) text = text.slice(tm[0].length);
    }
    // "2 large onions"
  }
  text = text.replace(/^of\s+/i, '');
  // split preparation notes
  const parts = text.split(/,|\(|\s-\s|;/);
  let name = parts[0].replace(/\)/g, '').trim();
  let prep = text.slice(parts[0].length).replace(/^[,;(\s-]+/, '').replace(/\)\s*$/, '').trim();
  // "salt and pepper, to taste"
  if (/to taste/i.test(name)) { prep = (prep ? prep + ', ' : '') + 'to taste'; name = name.replace(/,?\s*to taste/i, '').trim(); }
  out.n = name;
  out.prep = prep;
  // convert oz/lb/cup
  if (EXTRA_UNIT_TO_BASE[out.u] && out.q != null) {
    const [bu, f] = EXTRA_UNIT_TO_BASE[out.u];
    out.q = Math.round(out.q * f);
    out.u = bu;
  } else if (EXTRA_UNIT_TO_BASE[out.u]) out.u = EXTRA_UNIT_TO_BASE[out.u][0];
  return out;
}

// ---------- quantities ----------
const MASS = { g: 1, kg: 1000, ml: 1, l: 1000, tsp: 5, tbsp: 15, pinch: 0.5 };

// Convert an ingredient amount into the catalogue entry's base unit.
// Returns { amount, base } or null when q is null ("to taste").
export function toBase(q, u, entry) {
  if (q == null || !Number.isFinite(q)) return null;
  const base = entry.base;
  if (u in MASS) {
    const grams = q * MASS[u];
    if (base === 'each') return { amount: entry.each ? grams / entry.each : (u === 'pinch' ? 0 : 1), base };
    return { amount: grams, base };
  }
  if (u === 'tin') {
    if (base === 'each') return { amount: q, base };
    return { amount: q * (entry.tin || entry.pack), base };
  }
  if (u === 'pack') {
    return { amount: q * entry.pack, base };
  }
  // '', clove, bunch -> counts
  if (base === 'each') return { amount: q, base };
  if (entry.each) return { amount: q * entry.each, base };
  if (entry.tin) return { amount: q * entry.tin, base };
  // No idea what one weighs. A few is probably packs (2 mozzarella); a lot can't be (10 capers).
  return { amount: (q > 4 ? 1 : q) * entry.pack, base };
}

export function packsNeeded(amount, entry) {
  if (!amount || amount <= 0) return 1;
  return Math.max(1, Math.ceil(amount / entry.pack - 0.08));
}

const round = (v, step) => Math.round(v / step) * step;

export function formatAmount(amount, base) {
  if (amount == null) return '';
  if (base === 'g' || base === 'ml') {
    const big = base === 'g' ? 'kg' : 'l';
    if (amount >= 1000) return `${+(amount / 1000).toFixed(2)}${big}`;
    if (amount >= 100) return `${round(amount, 10)}${base}`;
    if (amount >= 10) return `${round(amount, 5)}${base}`;
    return `${+amount.toFixed(1)}${base}`;
  }
  return niceNumber(amount);
}

const FRAC_OUT = [[0.25, '¼'], [1 / 3, '⅓'], [0.5, '½'], [2 / 3, '⅔'], [0.75, '¾']];
export function niceNumber(v) {
  if (v == null) return '';
  const whole = Math.floor(v + 1e-9);
  const frac = v - whole;
  if (frac < 0.08) return String(whole);
  if (frac > 0.92) return String(whole + 1);
  if (whole >= 10) return String(Math.round(v));
  let best = FRAC_OUT[0];
  for (const f of FRAC_OUT) if (Math.abs(f[0] - frac) < Math.abs(best[0] - frac)) best = f;
  return whole ? `${whole}${best[1]}` : best[1];
}

// Human-readable quantity for a recipe ingredient after scaling.
export function formatIngredientQty(q, u) {
  if (q == null) return '';
  if (u === 'g' || u === 'ml') {
    if (q >= 1000) return formatAmount(q, u);
    return `${q >= 100 ? round(q, 5) : q >= 10 ? Math.round(q) : +q.toFixed(1)}${u}`;
  }
  if (u === 'kg' || u === 'l') return `${+q.toFixed(2)}${u}`;
  const n = niceNumber(q);
  if (!u) return n;
  const plural = q > 1 && ['clove', 'tin', 'pinch', 'pack'].includes(u) ? 's' : (q > 1 && u === 'bunch' ? 'es' : '');
  return `${n} ${u}${plural}`;
}

export function scaleIngredient(ing, factor) {
  return { ...ing, q: ing.q == null ? null : ing.q * factor };
}

// Union of diet flags for a recipe's ingredients.
export function recipeFlags(recipe, catalogue) {
  const flags = new Set(recipe.flags || []);
  for (const ing of recipe.ingredients || []) {
    const key = ing.key || matchIngredient(ing.n, catalogue);
    const e = key && catalogue[key];
    if (e) e.flags.forEach(f => flags.add(f));
    else guessFlags(ing.n).forEach(f => flags.add(f));
  }
  return flags;
}

const FLAG_WORDS = {
  fish: /\b(fish|salmon|cod|haddock|tuna|mackerel|sardines?|anchov\w*|trout|sea ?bass|pollock|hake|plaice|kipper|basa|tilapia|swordfish|bream|monkfish|halibut|worcestershire)\b/,
  shellfish: /\b(prawns?|shrimps?|crab|lobster|mussels?|clams?|scallops?|squid|calamari|oysters?|langoustines?)\b/,
  pork: /\b(pork|bacon|ham|chorizo|pancetta|sausages?|prosciutto|salami|lardons|gammon|nduja)\b/,
  'red-meat': /\b(beef|steak|lamb|mince|veal|venison|pork|bacon|ham|chorizo|sausages?|gammon)\b/,
  poultry: /\b(chicken|turkey|duck)\b/,
  dairy: /\b(milk|cheese|butter|cream|yogh?urt|cheddar|mozzarella|parmesan|feta|halloumi|ricotta|mascarpone|creme fraiche|paneer|ghee)\b/,
  egg: /\b(eggs?|mayonnaise|mayo)\b/,
  gluten: /\b(flour|bread|pasta|spaghetti|penne|noodles?|couscous|breadcrumbs?|tortillas?|wraps?|soy sauce|barley|naan|pitta)\b/,
  nuts: /\b(nuts?|almonds?|cashews?|peanuts?|walnuts?|pecans?|hazelnuts?|pistachios?|pesto)\b/,
};
export function guessFlags(name) {
  const n = norm(name);
  const out = [];
  for (const [f, re] of Object.entries(FLAG_WORDS)) if (re.test(n)) out.push(f);
  if (out.some(f => ['fish', 'shellfish'].includes(f)) === false && out.some(f => ['pork', 'red-meat', 'poultry'].includes(f))) out.push('meat');
  return out;
}

// Does the recipe pass the user's exclusions?
export function allowedByDiet(recipe, exclude, catalogue) {
  if (!exclude || !exclude.length) return true;
  const flags = recipeFlags(recipe, catalogue);
  return !exclude.some(f => flags.has(f));
}

// Approx cost of cooking this recipe at `servings` (proportional, not whole packs).
export function recipeCost(recipe, servings, catalogue, cupboard = []) {
  const factor = servings / (recipe.serves || 2);
  const skip = new Set(cupboard);
  let total = 0;
  for (const ing of recipe.ingredients) {
    const key = ing.key || matchIngredient(ing.n, catalogue);
    const e = key && catalogue[key];
    if (!e || e.cupboard || skip.has(key)) continue;
    const b = toBase(ing.q == null ? null : ing.q * factor, ing.u, e);
    if (!b) continue;
    total += (b.amount / e.pack) * e.price;
  }
  return total;
}

// ---------- shopping list ----------
// entries: [{ recipe, servings }]. Returns merged, priced list.
export function buildShoppingList(entries, catalogue, { cupboard = [], have = [], extras = [] } = {}) {
  const cupboardSet = new Set(cupboard);
  const haveSet = new Set(have);
  const map = new Map();
  let lines = 0;
  for (const { recipe, servings } of entries) {
    const factor = servings / (recipe.serves || 2);
    for (const ing of recipe.ingredients) {
      lines++;
      const key = ing.key || matchIngredient(ing.n, catalogue);
      const e = key ? catalogue[key] : null;
      if (e) {
        let item = map.get(key);
        if (!item) {
          item = { key, name: capitalise(key), aisle: e.aisle, base: e.base, amount: 0, toTaste: false,
            recipes: [], search: e.search, entry: e, known: true, defaultCupboard: !!e.cupboard };
          map.set(key, item);
        }
        const b = toBase(ing.q == null ? null : ing.q * factor, ing.u, e);
        if (b) item.amount += b.amount; else item.toTaste = true;
        if (!item.recipes.includes(recipe.title)) item.recipes.push(recipe.title);
      } else {
        const id = 'x:' + norm(ing.n) + '|' + (ing.u || '');
        let item = map.get(id);
        if (!item) {
          item = { key: id, name: capitalise(ing.n), aisle: 'Other', base: ing.u || 'each', unit: ing.u || '',
            amount: 0, toTaste: false, recipes: [], search: norm(ing.n), entry: null, known: false, defaultCupboard: false };
          map.set(id, item);
        }
        if (ing.q != null) item.amount += ing.q * factor; else item.toTaste = true;
        if (!item.recipes.includes(recipe.title)) item.recipes.push(recipe.title);
      }
    }
  }
  for (const x of extras) {
    const key = matchIngredient(x.name, catalogue);
    const e = key && catalogue[key];
    const id = key || 'extra:' + norm(x.name);
    let item = map.get(id);
    if (!item) {
      item = { key: id, name: capitalise(key || x.name), aisle: e ? e.aisle : 'Other', base: e ? e.base : 'each',
        amount: 0, toTaste: false, recipes: [], search: e ? e.search : norm(x.name), entry: e || null,
        known: !!e, defaultCupboard: false };
      map.set(id, item);
    }
    item.extraPacks = (item.extraPacks || 0) + (x.packs || 1);
    item.isExtra = true;
  }

  const items = [];
  const skipped = [];
  for (const item of map.values()) {
    const e = item.entry;
    if (e) {
      const recipePacks = item.amount > 0 ? packsNeeded(item.amount, e) : (item.recipes.length ? 1 : 0);
      item.packs = recipePacks + (item.extraPacks || 0);
      item.price = item.packs * e.price;
      item.display = item.amount > 0 ? formatAmount(item.amount, item.base) : (item.toTaste ? 'to taste' : '');
      item.packLabel = `${item.packs} × ${formatAmount(e.pack, e.base === 'each' ? 'each' : e.base)}${e.base === 'each' ? ' pk' : ''}`;
    } else {
      item.packs = item.extraPacks || 1;
      item.price = null;
      item.display = item.amount > 0 ? formatIngredientQty(item.amount, item.unit || '') : (item.toTaste ? 'to taste' : '');
      item.packLabel = '';
    }
    const inCupboard = cupboardSet.has(item.key);
    if ((inCupboard && !item.isExtra) || haveSet.has(item.key)) { item.skipReason = haveSet.has(item.key) ? 'have' : 'cupboard'; skipped.push(item); }
    else items.push(item);
  }
  const byAisle = (a, b) => aisleRank(a.aisle) - aisleRank(b.aisle) || a.name.localeCompare(b.name);
  items.sort(byAisle);
  skipped.sort(byAisle);
  const total = items.reduce((s, i) => s + (i.price || 0), 0);
  const unpriced = items.filter(i => i.price == null).length;
  return { items, skipped, total, unpriced, ingredientLines: lines, merged: Math.max(0, lines - map.size + extras.length) };
}

const AISLE_ORDER = ['Fruit & veg', 'Meat & poultry', 'Fish', 'Dairy & eggs', 'Bakery', 'Pasta, rice & grains',
  'Tins & jars', 'Sauces & condiments', 'Herbs & spices', 'Baking', 'World foods', 'Frozen', 'Other'];
export const aisleRank = a => { const i = AISLE_ORDER.indexOf(a); return i < 0 ? 99 : i; };

export function capitalise(s) { s = String(s || ''); return s.charAt(0).toUpperCase() + s.slice(1); }

// Default store-cupboard keys from the catalogue.
export function defaultCupboard(catalogue) {
  return Object.entries(catalogue).filter(([, e]) => e.cupboard).map(([k]) => k);
}
