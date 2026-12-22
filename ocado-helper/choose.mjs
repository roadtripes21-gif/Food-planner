// Deciding which of Ocado's search results to buy. Pure, so it can be tested.

const words = s => String(s || '').toLowerCase().replace(/[’']/g, '').split(/[^a-z0-9%&]+/).filter(Boolean)
  .map(w => (w.length > 3 ? w.replace(/(?<=o)es$|(?<!s)s$/, '') : w));
const hits = (wanted, text) => { const have = new Set(words(text)); return wanted.filter(w => have.has(w)).length; };
const mentions = (text, phrase) => { const w = words(phrase); return w.length > 0 && hits(w, text) === w.length; };

const MAX_PACKS = 20;
const SPECIAL = /lacto\s?free|\b(lactose|gluten|dairy|egg|wheat|sugar)[ -]free\b|\bfree from\b|\bvegan\b|\bplant[ -]based\b|\breduced (fat|salt|sugar)\b/i;

/** "350g", "4 x 400ml", "1.5kg", "6 per pack" -> { amount, unit: 'g' | 'ml' | 'each', count? }, or null. */
export function parseSize(text) {
  const t = String(text || '').trim().toLowerCase();
  let m = /^(?:(\d+)\s*x\s*)?(\d+(?:\.\d+)?)\s*(kg|g|ml|cl|l|litres?)\b/.exec(t);
  if (m) {
    const [mult, unit] = { kg: [1000, 'g'], g: [1, 'g'], ml: [1, 'ml'], cl: [10, 'ml'] }[m[3]] || [1000, 'ml'];
    return { amount: Number(m[1] || 1) * Number(m[2]) * mult, unit, ...(m[1] ? { count: Number(m[1]) } : {}) };
  }
  m = /^(\d+)\s*(per pack|pack)\b/.exec(t);
  if (m) return { amount: Number(m[1]), unit: 'each' };
  return /\bper item\b/.test(t) ? { amount: 1, unit: 'each' } : null;
}

/** "£2.86" or "75p" -> pounds */
export function parsePrice(text) {
  const m = /£\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*p\b/.exec(String(text || ''));
  return m ? (m[1] ? Number(m[1]) : Number(m[2]) / 100) : null;
}

/** The size of a product. Without a printed one, works it out from the price per kilo, or the title. */
export function sizeOf(p) {
  const size = parseSize(p.size);
  if (size) return size;
  const per = /per (kilo|kg|litre)\b/i.exec(p.size || '');
  const rate = per && parsePrice(p.size);
  if (rate && p.price) return { amount: Math.round((p.price / rate) * 1000), unit: per[1].toLowerCase() === 'litre' ? 'ml' : 'g' };
  const inTitle = /\b(?:\d+\s*x\s*)?\d+(?:\.\d+)?\s*(?:kg|g|ml|cl|l)\b/i.exec(p.title || '');
  return inTitle ? parseSize(inTitle[0]) : null;
}

/**
 * What one pack gives, in the units of `need`: { amount, rough }, or null if they can't be compared.
 * `rough` means it went through an average weight (5 onions against a 1kg bag).
 */
function packGives(p, need) {
  const size = sizeOf(p);
  if (!size) return null;
  if (size.unit === need.unit) return { amount: size.amount, rough: false };
  if (need.unit === 'each') {
    if (size.count) return { amount: size.count, rough: false };
    if (need.each) return { amount: size.amount / need.each, rough: true };
    const n = /\b([1-9]\d?)\b(?!\s*(?:%|x\b|kg|g\b|ml|cl|l\b|cm|\.))/i.exec(p.title || ''); // "Oxo 12 Beef Stock Cubes"
    return n ? { amount: Number(n[1]), rough: false } : null;
  }
  if (size.unit === 'each') return need.each ? { amount: size.amount * need.each, rough: true } : null;
  return { amount: size.amount, rough: true }; // g against ml: near enough for food
}

/** Packs of this product that cover `need` (allowing a little short), or null if its size can't be compared. */
function packsToCover(p, need) {
  const gives = packGives(p, need);
  if (!gives || !(gives.amount > 0)) return null;
  return Math.min(MAX_PACKS, Math.max(1, Math.ceil(need.amount / gives.amount - (gives.rough ? 0.25 : 0.08))));
}

/** How many packs of this product to buy. If sizes can't be compared, the app's own estimate. */
export function packsFor(item, p) {
  return (item.need && packsToCover(p, item.need)) || item.packs;
}

/** The products worth considering, before any brand preference. */
function suitable(products, item, pick) {
  let list = products.some(p => !p.ad) ? products.filter(p => !p.ad) : products;
  if (!list.length) return list;
  // Ocado groups results by aisle, closest match first: stay in the first group,
  // so "garlic" never becomes garlic bread because it's cheaper.
  list = list.filter(p => p.section === list[0].section);

  const wantsOrganic = [item.search, pick.brand].some(t => mentions(t, 'organic'));
  if (pick.noOrganic && !wantsOrganic) {
    const plain = list.filter(p => !mentions(p.title, 'organic'));
    if (plain.length) list = plain;
  }
  // Special-diet versions only when you ask for them.
  if (!SPECIAL.test(`${item.search} ${pick.brand || ''}`)) {
    const usual = list.filter(p => !SPECIAL.test(p.title));
    if (usual.length) list = usual;
  }
  return list;
}

const score = (p, item) => hits(words(item.search), `${p.title} ${p.size}`);

/**
 * The best value way to cover what's needed. Food you won't use counts against a pack, so a bag
 * of ten onions doesn't beat a 3-pack by being 10p cheaper, but it can by being much cheaper.
 * Products whose size can't be compared come last.
 */
function bestValue(list, item) {
  const target = item.need || item.usual;
  if (target) {
    let sized = list.filter(p => p.price != null && packsToCover(p, target));
    // With no amount to go by, don't let a tiny pack win for being cheap.
    if (!item.need) sized = sized.filter(p => packGives(p, target).amount >= target.amount * 0.6);
    if (sized.length) {
      const cost = p => {
        const packs = packsToCover(p, target);
        const spare = Math.max(0, (packGives(p, target).amount * packs) / target.amount - 1);
        return p.price * packs * (1 + Math.min(1, spare / 4));
      };
      return sized.reduce((a, b) => (cost(b) < cost(a) ? b : a));
    }
    return list[0];
  }
  return list.reduce((a, b) => ((b.price ?? Infinity) < (a.price ?? Infinity) ? b : a));
}

const BIGGER_PACK_EXTRA = 1.25; // how much more one bigger pack may cost than several small ones

/** One bigger pack in place of several small ones, if it costs about the same and isn't far too much. */
function biggerPack(list, item, product) {
  const packs = item.need && packsToCover(product, item.need);
  if (!(packs > 1) || product.price == null) return product;
  const enough = packGives(product, item.need).amount * packs;
  let best = product, bestPacks = packs, bestCost = Infinity;
  for (const p of list) {
    const n = p.price != null && score(p, item) >= score(product, item) && packsToCover(p, item.need);
    if (!n || n >= packs || p.price * n > product.price * packs * BIGGER_PACK_EXTRA) continue;
    if (packGives(p, item.need).amount * n > Math.max(enough * 1.25, item.need.amount * 1.5)) continue;
    if (n < bestPacks || (n === bestPacks && p.price * n < bestCost)) { best = p; bestPacks = n; bestCost = p.price * n; }
  }
  return best;
}

/** Similar products (same kind, not this one) you already had in the trolley: "2 x Natoora Root Ginger". */
export function similarInTrolley(products, item, pick, product, ours = new Set()) {
  const seen = new Set([product.id]);
  return suitable(products, item, { ...pick, noOrganic: false }).filter(p => p.have > 0 && !ours.has(p.id) && score(p, item) >= score(product, item) && !seen.has(p.id) && seen.add(p.id))
    .map(p => `${p.have} x ${p.title}`);
}

/**
 * products: search results in Ocado's order, [{ id, title, size, price, section, ad }]
 * item: { search, packs, need?: { amount, unit, each? }, usual?: { amount, unit, each? } }
 * pick: { brand?: string, value?: boolean, noOrganic?: boolean, warnOver?: percent }
 * Returns { product, packs, brandFound, organic } or null.
 */
export function chooseProduct(products, item, pick = {}) {
  let list = suitable(products, item, pick);
  if (!list.length) return null;
  const best = Math.max(...list.map(p => score(p, item)));
  let brandFound = true;
  if (pick.brand) {
    const branded = list.filter(p => mentions(p.title, pick.brand) && score(p, item) >= best / 2);
    brandFound = branded.length > 0;
    if (brandFound) list = branded;
  }

  let product = list[0];
  if (pick.value) {
    const top = Math.max(...list.map(p => score(p, item)));
    product = bestValue(list.filter(p => score(p, item) === top), item);
  }
  product = biggerPack(list, item, product);
  return { product, packs: packsFor(item, product), brandFound, organic: mentions(product.title, 'organic') };
}

/** Anything about the amount that you should look at, in words, or ''. `packs` is what went into the trolley. */
export function amountNote(item, p, packs) {
  const { need } = item;
  if (!need) return '';
  const show = n => (need.unit === 'each' ? String(Math.round(n * 10) / 10) : n >= 1000 ? `${Math.round(n / 10) / 100}${need.unit === 'g' ? 'kg' : ' litres'}` : `${Math.round(n)}${need.unit}`);
  const gives = packGives(p, need);
  if (!gives) return `could not compare the pack size, so check the amount (you need ${show(need.amount)})`;
  const got = gives.amount * packs;
  const short = gives.rough ? 0.25 : 0.08;
  if (got < need.amount - gives.amount * short - 1e-6) return `only ${gives.rough ? 'about ' : ''}${show(got)} added, you need ${show(need.amount)}`;
  if (packs === 1 && got > need.amount * 4 && p.price >= 5) return `big pack: ${show(got)}, you need ${show(need.amount)}`;
  return '';
}

/**
 * When your preferred brand was bought: the cheapest similar product of another brand that gives
 * about the same amount, as { id, title, size, packs, cost, paid, saving, percent }. Null unless the
 * brand costs at least `pick.warnOver` percent more.
 */
export function cheaperThanBrand(products, item, pick, { product, packs }) {
  if (!pick?.brand || !pick.warnOver || product.price == null) return null;
  const target = item.need || item.usual;
  const mine = target && packGives(product, target);
  const paid = product.price * packs;
  let best = null;
  for (const p of suitable(products, item, pick)) {
    if (p.price == null || mentions(p.title, pick.brand) || score(p, item) < score(product, item)) continue;
    let n = packs;
    let ratio = 1; // how much it gives, against what was bought
    if (mine) {
      const gives = packGives(p, target);
      if (!gives) continue;
      n = Math.max(1, Math.round((mine.amount * packs) / gives.amount));
      if (item.need) n = Math.max(n, packsToCover(p, item.need));
      ratio = (gives.amount * n) / (mine.amount * packs);
      if (ratio < 0.8 || ratio > 1.35) continue;
    } else if (!p.size || p.size !== product.size) continue;
    const cost = p.price * n;
    // Dearer both at the till and for the amount, so a smaller pack alone doesn't set it off.
    const percent = (Math.min(paid / cost, (paid / cost) * ratio) - 1) * 100;
    if (percent < pick.warnOver - 1e-6 || (best && cost >= best.cost)) continue;
    best = { id: p.id, title: p.title, size: p.size, packs: n, cost, paid, saving: paid - cost, percent: Math.round(percent) };
  }
  return best;
}
