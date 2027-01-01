// Choosing dinners for "Fill the week". Pure, so it can be tested.

const MAINS = ['chicken', 'beef', 'pork', 'lamb', 'vegetarian', 'vegan', 'fish'];
export const mainOf = r => (r && (r.tags || []).find(t => MAINS.includes(t))) || 'other';

// Kinds of dish, from the title and tags, so a week doesn't get two stir fries or two curries.
const KINDS = {
  'stir fry or noodles': /stir.?fr|noodle|chow mein|ramen|udon|pad thai/,
  curry: /curry|tikka|masala|korma|madras|jalfrezi|balti|biryani|vindaloo|rogan josh|\b(dal|dhal|daal)\b/,
  pasta: /pasta|spaghetti|penne|linguine|tagliatelle|fusilli|rigatoni|lasagne|lasagna|macaroni|gnocchi|orzo|pappardelle|tortellini|ravioli|orecchiette/,
  mexican: /taco|fajita|burrito|enchilada|nacho|quesadilla/,
  pie: /\b(pie|pies|pasty|pasties)\b/,
  burger: /burger/,
  pizza: /pizza/,
  traybake: /tray.?bake/,
  risotto: /risotto/,
  soup: /\bsoup\b/,
  stew: /stew|casserole|hotpot|tagine/,
  salad: /salad/,
};
export function kindsOf(r) {
  const text = r ? `${r.title} | ${(r.tags || []).join(' | ')}`.toLowerCase() : '';
  return Object.keys(KINDS).filter(k => KINDS[k].test(text));
}

// How strongly to avoid a recipe, from how recently it was planned or offered.
// recent: array of recipe ids, newest last (picks from earlier fills/weeks).
export function recencyPenalty(id, recent) {
  const idx = recent.lastIndexOf(id);
  if (idx < 0) return 1;
  const age = recent.length - 1 - idx; // 0 = most recent
  if (age < 7) return 0.03;   // offered in the last fill or so: almost never again
  if (age < 14) return 0.12;
  if (age < 28) return 0.35;
  return 0.7;
}

/**
 * days: array(7) of { id, servings, locked } | null
 * Plans `nights` dinners, counting locked ones. Days already holding a dinner are
 * reshuffled first, then empty days from Monday; unlocked days over the number are cleared.
 * Returns the new days array.
 * opts: { nights: 1-7, pool: recipes allowed by diet, match: optional test new dinners must pass, recent: ids, favourites: ids, custom: ids, servings, rng }
 */
export function fillWeek(days, { pool, match = () => true, recent = [], favourites = [], custom = [], servings = 2, nights = 7, rng = Math.random }) {
  const keep = days.map(d => (d && d.locked ? d : null));
  const keptIds = new Set(keep.filter(Boolean).map(d => d.id));
  const candidates = pool.filter(r => !keptIds.has(r.id) && match(r)).map(r => {
    let w = favourites.includes(r.id) ? 4 : 1;
    if (custom.includes(r.id)) w += 1;
    w *= recencyPenalty(r.id, recent);
    return { r, key: rng() ** (1 / w) };
  }).sort((a, b) => b.key - a.key);

  const out = keep.slice();
  const open = [0, 1, 2, 3, 4, 5, 6].filter(i => !out[i]);
  const wanted = Math.max(0, nights - (7 - open.length));
  const slots = new Set([...open.filter(i => days[i]), ...open.filter(i => !days[i])].slice(0, wanted));
  // kinds of dish already in the week: locked dinners first, then each new pick
  const used = new Set(out.filter(Boolean).flatMap(d => kindsOf(pool.find(r => r.id === d.id))));
  for (let i = 0; i < 7; i++) {
    if (!slots.has(i)) continue;
    const weekday = i < 5;
    const prev = i > 0 && out[i - 1] ? pool.find(r => r.id === out[i - 1].id) : null;
    const next = i < 6 && out[i + 1] ? pool.find(r => r.id === out[i + 1].id) : null;
    const avoid = new Set([mainOf(prev), mainOf(next)].filter(m => m !== 'other'));
    const inTime = (x, max = 45) => !weekday || x.r.time <= max;
    const fresh = x => !kindsOf(x.r).some(k => used.has(k));
    // strictest first; each rule is only dropped when nothing satisfies it
    const rules = [
      x => fresh(x) && inTime(x) && !avoid.has(mainOf(x.r)),
      x => fresh(x) && inTime(x),
      x => fresh(x) && inTime(x, 60),
      x => fresh(x),
      x => inTime(x) && !avoid.has(mainOf(x.r)),
      x => inTime(x, 60),
    ];
    let idx = -1;
    for (const ok of rules) if ((idx = candidates.findIndex(ok)) >= 0) break;
    if (idx < 0) idx = 0;
    const pick = candidates.splice(idx, 1)[0];
    if (!pick) break;
    const old = days[i];
    out[i] = { id: pick.r.id, servings: old?.servings || servings };
    kindsOf(pick.r).forEach(k => used.add(k));
  }
  return out;
}
