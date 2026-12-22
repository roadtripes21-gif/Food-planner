// Deciding which of Ocado's search results to buy. Pure, so it can be tested.

const words = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/yogurt/g, 'yoghurt').replace(/cous cous/g, 'couscous').replace(/sundried/g, 'sun dried').replace(/[’']/g, '').split(/[^a-z0-9%&]+/).filter(Boolean)
  .map(w => (w.length > 3 ? w.replace(/(?<=o)es$|(?<!s)s$/, '') : w));
const hits = (wanted, text) => { const have = new Set(words(text)); return wanted.filter(w => have.has(w)).length; };
const mentions = (text, phrase) => { const w = words(phrase); return w.length > 0 && hits(w, text) === w.length; };

const MAX_PACKS = 20;
// Words that make something a different product from the plain ingredient. Fine if you asked for them.
const DIFFERENT = new RegExp('\\b(' + [
  'lacto ?free', '(?:lactose|gluten|dairy|egg|wheat|sugar|fat)[ -]free', 'free from', 'made without', 'vegan', 'plant[ -]based',
  'reduced (?:fat|salt|sugar)', 'lighter', 'whole ?wheat', 'whole ?grain', 'protein', 'low carb', 'low fat', 'high fibre', 'baby', 'mini', 'miniature',
  'microwave(?:able)?', 'ready to heat', 'pre-?cooked', 'cooked', 'steamed', 'frozen', 'smoked', 'pickled', 'marinated', 'breaded', 'battered', 'stuffed',
  'roast(?:ed)?', 'braised', 'crispy', 'skewers?', 'kebabs?', 'marinade', 'nduja', 'spicy', 'filled', 'paste', 'giant', 'marzipan',
  'slices', 'sliced', 'spreadable', 'crisps', 'flavou?r(?:ed)?', 'kit',
  'coconut', 'garlic', 'lemon', 'lime', 'chilli', 'truffle', 'balsamic', 'caramelised', 'pilau', 'fajita', 'piri[ -]piri', 'tikka', 'teriyaki', 'bbq', 'salt (?:and|&) pepper',
].join('|') + ')\\b', 'gi');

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

const score = (p, item) => hits(words(item.search), `${p.title} ${p.size}`);
const isBrand = (p, pick) => mentions(p.title, pick.brand);

/** Is this a different kind of product from the plain ingredient (flavoured, microwave, gluten free and so on)? */
function isDifferent(p, asked) {
  return (p.title.toLowerCase().match(DIFFERENT) || []).some(w => !mentions(asked, w));
}

/**
 * The products worth considering from one or more searches, before any brand preference.
 * Each of these steps only applies if it leaves something to buy.
 */
function suitable(lists, item, pick) {
  const keep = (list, test) => { const some = list.filter(test); return some.length ? some : list; };
  const asked = `${item.name || ''} ${item.search} ${pick.brand || ''}`;
  const every = words(item.search);
  const all = lists.map(list => {
    const real = keep(list, p => !p.ad);
    // Ocado sometimes shows the obvious choice only as an advert, so one that matches every word counts.
    const ads = list.filter(p => p.ad && !real.includes(p) && !real.some(r => r.id === p.id) && hits(every, p.title) === every.length);
    return [...real, ...ads.map(p => ({ ...p, section: real[0].section }))];
  });
  const plain = all.map(list => list.filter(p => !isDifferent(p, asked)));
  // Ocado groups results by aisle, closest match first: stay in the first group with the plain
  // product in it, so "garlic" never becomes garlic bread because it's cheaper.
  const seen = new Set();
  let list = (plain.some(l => l.length) ? plain : all).flatMap(l => l.filter(p => p.section === l[0].section))
    .filter(p => !seen.has(p.id) && seen.add(p.id));
  if (!list.length) return list;
  if (pick.noOrganic && !mentions(asked, 'organic')) list = keep(list, p => !mentions(p.title, 'organic'));
  // It must be the ingredient itself: words like "closed cup" or "5% fat" in the search only help to choose.
  const named = words(item.name).filter(w => words(item.search).includes(w) && w !== 'fresh');
  const core = named.length ? named : words(item.search);
  const most = Math.max(...list.map(p => hits(core, p.title)));
  return list.filter(p => hits(core, p.title) === most);
}

// How much leftover food counts against a choice. At 2, leaving as much again as you need
// makes something seem three times the price. Food that keeps matters far less.
const WASTE_FRESH = 2;
const WASTE_KEEPS = 0.15;
const EXTRA_PACK = 0.15; // one bigger pack beats several small ones when there's little in it
const MISSING_WORD = 0.1;
const TOO_BIG = { fresh: 2, keeps: 3.5 }; // how many times more food than another brand before yours gives way

const costOf = buys => buys.reduce((s, b) => s + b.product.price * b.packs, 0);
const amountOf = (buys, need) => buys.reduce((s, b) => s + packGives(b.product, need).amount * b.packs, 0);
/** How much a choice gives against what's needed: 1 is exact, 2 is twice as much. */
const timesNeeded = (buys, need) => Math.max(1, amountOf(buys, need) / need.amount);
const brandWord = p => words(p.title)[0];

/** Every sensible way to cover the need: some of one product, or two sizes of the same brand. */
function waysToBuy(list, need) {
  const ways = [];
  for (const a of list) {
    const enough = packsToCover(a, need);
    ways.push([{ product: a, packs: enough }]);
    const each = packGives(a, need).amount;
    for (let n = 1; n < enough; n++) {
      const left = { ...need, amount: need.amount - n * each };
      if (left.amount <= 0) break;
      for (const b of list) {
        // The second is always the smaller size, to top up the first.
        if (b.id === a.id || brandWord(b) !== brandWord(a) || packGives(b, need).amount >= each) continue;
        const packs = packsToCover(b, left);
        if (n + packs <= MAX_PACKS) ways.push([{ product: a, packs: n }, { product: b, packs }]);
      }
    }
  }
  return ways;
}

/** The best way to buy an item from these products: [{ product, packs }, ...]. */
function bestBuys(list, item, value) {
  const { need, usual } = item;
  if (!need) {
    let from = value ? list.filter(p => p.price != null) : [];
    // With no amount to go by, don't let a tiny pack win for being cheap.
    if (usual) from = from.filter(p => (packGives(p, usual)?.amount || 0) >= usual.amount * 0.6);
    const cost = p => p.price * (usual ? packsToCover(p, usual) : 1);
    return [{ product: from.length ? from.reduce((a, b) => (cost(b) < cost(a) ? b : a)) : list[0], packs: item.packs }];
  }
  const sized = list.filter(p => p.price != null && packsToCover(p, need));
  if (!sized.length) return [{ product: list[0], packs: packsFor(item, list[0]) }];
  const wanted = words(item.search).length;
  const waste = item.keeps ? WASTE_KEEPS : WASTE_FRESH;
  const count = buys => buys.reduce((s, b) => s + b.packs, 0);
  const rate = buys => costOf(buys)
    * (1 + waste * (timesNeeded(buys, need) - 1))
    * (1 + Math.min(0.3, EXTRA_PACK * (count(buys) - 1)))
    * (1 + MISSING_WORD * Math.min(3, wanted - Math.min(...buys.map(b => score(b.product, item)))));
  const best = ways => ways.reduce((a, b) => (rate(b) < rate(a) ? b : a));
  const ways = waysToBuy(sized, need);
  const overall = best(ways);
  if (value) return overall;
  // Ocado's top result, unless that leaves far more over, or is several packs where one bigger one would do.
  const top = best(ways.filter(w => w[0].product === sized[0]));
  const wasteful = !item.keeps && timesNeeded(top, need) >= 2 * timesNeeded(overall, need);
  return wasteful || (count(overall) < count(top) && costOf(overall) <= costOf(top) * 1.25) ? overall : top;
}

/** Similar products (same kind, not these) you already had in the trolley: "2 x Natoora Root Ginger". */
export function similarInTrolley(lists, item, pick, buys, ours = new Set()) {
  const bought = new Set(buys.map(b => b.product.id));
  const least = Math.min(...buys.map(b => score(b.product, item)));
  return suitable(lists, item, { ...pick, noOrganic: false })
    .filter(p => p.have > 0 && !ours.has(p.id) && !bought.has(p.id) && score(p, item) >= least).map(p => `${p.have} x ${p.title}`);
}

/**
 * lists: one or more searches' results in Ocado's order, [{ id, title, size, price, section, ad }]
 * item: { name, search, packs, keeps?, need?: { amount, unit, each? }, usual?: { amount, unit, each? } }
 * pick: { brand?: string, value?: boolean, noOrganic?: boolean, warnOver?: percent }
 * Returns { buys: [{ product, packs }], brandFound, brandTooBig, wasteful, organic } or null.
 */
export function choose(lists, item, pick = {}) {
  const list = suitable(lists, item, pick);
  if (!list.length) return null;
  const branded = pick.brand ? list.filter(p => isBrand(p, pick)) : [];
  const brandFound = !pick.brand || branded.length > 0;
  let buys = bestBuys(branded.length ? branded : list, item, pick.value);
  const compare = b => item.need && b.every(x => x.product.price != null && packGives(x.product, item.need));
  // Your brand gives way when it only comes in far bigger packs than you need, and another isn't dearer.
  let brandTooBig = false;
  const others = branded.length ? list.filter(p => !isBrand(p, pick)) : [];
  if (others.length && compare(buys)) {
    const other = bestBuys(others, item, true);
    if (compare(other) && timesNeeded(buys, item.need) >= timesNeeded(other, item.need) * TOO_BIG[item.keeps ? 'keeps' : 'fresh'] && costOf(other) <= costOf(buys)) {
      buys = other;
      brandTooBig = true;
    }
  }
  return {
    buys, brandFound, brandTooBig,
    wasteful: brandTooBig || (compare(buys) && timesNeeded(buys, item.need) > (item.keeps ? 3 : 1.3)),
    organic: buys.some(b => mentions(b.product.title, 'organic')),
  };
}

/** "2 x M&S Chicken Breast Fillets (300g) + M&S Chicken Breast Fillets (1kg)" */
export const describe = buys => buys.map(b => `${b.packs > 1 ? `${b.packs} x ` : ''}${b.product.title}${parseSize(b.product.size)?.unit && !/^ordinarily/i.test(b.product.size) ? ` (${b.product.size})` : ''}`).join(' + ');

/** Anything about the amount that you should look at, in words, or ''. `buys` is what went into the trolley. */
export function amountNote(item, buys) {
  const { need } = item;
  if (!need) return '';
  const show = n => (need.unit === 'each' ? String(Math.round(n * 10) / 10) : n >= 1000 ? `${Math.round(n / 10) / 100}${need.unit === 'g' ? 'kg' : ' litres'}` : `${Math.round(n)}${need.unit}`);
  const gives = buys.map(b => packGives(b.product, need));
  if (gives.some(g => !g)) return `could not compare the pack size, so check the amount (you need ${show(need.amount)})`;
  const got = amountOf(buys, need);
  const rough = gives.some(g => g.rough);
  if (got < need.amount - Math.max(...gives.map(g => g.amount)) * (rough ? 0.25 : 0.08) - 1e-6) return `only ${rough ? 'about ' : ''}${show(got)} added, you need ${show(need.amount)}`;
  if (got > need.amount * 4 && costOf(buys) >= 5) return `big pack: ${show(got)}, you need ${show(need.amount)}`;
  return '';
}

/**
 * When your preferred brand was bought: the best similar buy of another brand that gives about the
 * same amount, as { buys, cost, paid, saving, percent }. Null unless your brand costs at least
 * `pick.warnOver` percent more.
 */
export function cheaperThanBrand(lists, item, pick, buys) {
  if (!pick?.brand || !pick.warnOver || !buys.every(b => b.product.price != null && isBrand(b.product, pick))) return null;
  const target = item.need || item.usual;
  const known = target && buys.every(b => packGives(b.product, target));
  const least = Math.min(...buys.map(b => score(b.product, item)));
  let others = suitable(lists, item, pick).filter(p => p.price != null && !isBrand(p, pick) && score(p, item) >= least);
  others = others.filter(p => (known ? packGives(p, target) : p.size && p.size === buys[0].product.size));
  if (!others.length) return null;
  // About as much as was bought, but never less than you need.
  const mine = known && amountOf(buys, target);
  const need = known && { ...target, amount: item.need ? Math.min(mine, item.need.amount) : mine };
  const other = known ? bestBuys(others, { ...item, need }, true)
    : [{ product: others.reduce((a, b) => (b.price < a.price ? b : a)), packs: buys[0].packs }];
  const ratio = known ? amountOf(other, target) / mine : 1; // how much it gives, against what was bought
  if (ratio < 0.7 || ratio > 1.5) return null;
  const paid = costOf(buys), cost = costOf(other);
  // Dearer both at the till and for the amount, so a smaller pack alone doesn't set it off.
  const percent = (Math.min(paid / cost, (paid / cost) * ratio) - 1) * 100;
  return percent < pick.warnOver - 1e-6 ? null : { buys: other, cost, paid, saving: paid - cost, percent: Math.round(percent) };
}
