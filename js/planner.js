// Choosing dinners for "Fill the week". Pure, so it can be tested.

const MAINS = ['chicken', 'beef', 'pork', 'lamb', 'vegetarian', 'vegan', 'fish'];
export const mainOf = r => (r && (r.tags || []).find(t => MAINS.includes(t))) || 'other';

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
 * Fills every day that is empty or not locked. Returns the new days array.
 * opts: { pool: recipes allowed by diet, match: optional test new dinners must pass, recent: ids, favourites: ids, custom: ids, servings, rng }
 */
export function fillWeek(days, { pool, match = () => true, recent = [], favourites = [], custom = [], servings = 2, rng = Math.random }) {
  const keep = days.map(d => (d && d.locked ? d : null));
  const keptIds = new Set(keep.filter(Boolean).map(d => d.id));
  const candidates = pool.filter(r => !keptIds.has(r.id) && match(r)).map(r => {
    let w = favourites.includes(r.id) ? 4 : 1;
    if (custom.includes(r.id)) w += 1;
    w *= recencyPenalty(r.id, recent);
    return { r, key: rng() ** (1 / w), quick: r.time <= 35 };
  }).sort((a, b) => b.key - a.key);

  const out = keep.slice();
  for (let i = 0; i < 7; i++) {
    if (out[i]) continue;
    const weekday = i < 5;
    const prev = i > 0 && out[i - 1] ? pool.find(r => r.id === out[i - 1].id) : null;
    const next = i < 6 && out[i + 1] ? pool.find(r => r.id === out[i + 1].id) : null;
    const avoid = new Set([mainOf(prev), mainOf(next)].filter(m => m !== 'other'));
    let idx = candidates.findIndex(x => (!weekday || x.quick || x.r.time <= 45) && !avoid.has(mainOf(x.r)));
    if (idx < 0) idx = candidates.findIndex(x => !weekday || x.r.time <= 60);
    if (idx < 0) idx = 0;
    const pick = candidates.splice(idx, 1)[0];
    if (!pick) break;
    const old = days[i];
    out[i] = { id: pick.r.id, servings: old?.servings || servings };
  }
  return out;
}
