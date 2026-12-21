// Deciding which of Ocado's search results to buy. Pure, so it can be tested.

const words = s => String(s || '').toLowerCase().replace(/[’']/g, '').split(/[^a-z0-9%&]+/).filter(Boolean)
  .map(w => (w.length > 3 ? w.replace(/(?<=o)es$|(?<!s)s$/, '') : w));
const hits = (wanted, text) => { const have = new Set(words(text)); return wanted.filter(w => have.has(w)).length; };
const mentions = (text, phrase) => { const w = words(phrase); return w.length > 0 && hits(w, text) === w.length; };

const SPECIAL = /lacto\s?free|\b(lactose|gluten|dairy|egg|wheat|sugar)[ -]free\b|\bfree from\b|\bvegan\b|\bplant[ -]based\b|\breduced (fat|salt|sugar)\b/i;

/** "350g", "4 x 400ml", "1.5kg", "6 per pack" -> { amount, unit: 'g' | 'ml' | 'each' }, or null. */
export function parseSize(text) {
  const t = String(text || '').trim().toLowerCase();
  let m = /^(?:(\d+)\s*x\s*)?(\d+(?:\.\d+)?)\s*(kg|g|ml|cl|l|litres?)\b/.exec(t);
  if (m) {
    const [mult, unit] = { kg: [1000, 'g'], g: [1, 'g'], ml: [1, 'ml'], cl: [10, 'ml'] }[m[3]] || [1000, 'ml'];
    return { amount: Number(m[1] || 1) * Number(m[2]) * mult, unit };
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

/** How many packs of this size cover what the recipes need (allowing a little short). */
export function packsFor(item, sizeText) {
  const size = parseSize(sizeText);
  if (!item.need || !size || size.unit !== item.need.unit) return item.packs;
  return Math.min(20, Math.max(1, Math.ceil(item.need.amount / size.amount - 0.08)));
}

/**
 * products: search results in Ocado's order, [{ id, title, size, price, section, ad }]
 * item: { search, packs, need?: { amount, unit } }
 * pick: { brand?: string, value?: boolean, noOrganic?: boolean }
 * Returns { product, packs, brandFound, organic } or null.
 */
export function chooseProduct(products, item, pick = {}) {
  let list = products.some(p => !p.ad) ? products.filter(p => !p.ad) : products;
  if (!list.length) return null;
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

  const wanted = words(item.search);
  const score = p => hits(wanted, `${p.title} ${p.size}`);
  const best = Math.max(...list.map(score));
  let brandFound = true;
  if (pick.brand) {
    const branded = list.filter(p => mentions(p.title, pick.brand) && score(p) >= best / 2);
    brandFound = branded.length > 0;
    if (brandFound) list = branded;
  }

  let product = list[0];
  if (pick.value) {
    const top = Math.max(...list.map(score));
    const cost = p => (p.price == null ? Infinity : p.price * packsFor(item, p.size));
    product = list.filter(p => score(p) === top).reduce((a, b) => (cost(b) < cost(a) ? b : a));
  }
  return { product, packs: packsFor(item, product.size), brandFound, organic: mentions(product.title, 'organic') };
}
