// Reading a recipe's method: the times in each step, which appliances it needs,
// and what to change to cook it in an air fryer. Pure, so it can be tested.

const FRACTION = { '½': 0.5, '¼': 0.25, '¾': 0.75 };
const NUM = '\\d+(?:\\.\\d+)?[½¼¾]?|[½¼¾]';
const TIME = new RegExp(`(?:\\b(half an|an|last) (hour)|(${NUM})(?:\\s*(?:-|–|to)\\s*(${NUM}))?\\s*(?:(?:more|further)\\s+)?(hours?|hrs?|minutes?|mins?|seconds?|secs?)\\b(?:\\s*(?:and\\s+)?(\\d+)\\s*(?:minutes?|mins?)\\b)?)`, 'gi');
// "2 minutes less than the packet", "cooked 2 minutes short", "30 minutes early": not something to time
const NOT_A_TIMER = /^\s*(less|short|early|earlier|before)\b/i;
const num = s => { const f = FRACTION[s.slice(-1)]; return f ? (Number(s.slice(0, -1)) || 0) + f : Number(s); };

/** Times in a step: [{ index, length, min, max, label }], min and max in seconds. */
export function findTimes(step) {
  const out = [];
  let from = 0; // where the words about this time begin: after the one before it
  for (const m of String(step).matchAll(TIME)) {
    const after = step.slice(m.index + m[0].length);
    if (NOT_A_TIMER.test(after)) continue;
    let min, max;
    if (m[2]) min = max = /half/i.test(m[1]) ? 1800 : 3600;
    else {
      const unit = /^h/i.test(m[5]) ? 3600 : /^m/i.test(m[5]) ? 60 : 1;
      const extra = m[6] ? Number(m[6]) * 60 : 0;
      min = num(m[3]) * unit + extra;
      max = (m[4] ? num(m[4]) : num(m[3])) * unit + extra;
    }
    if (!(min > 0) || max > 24 * 3600) continue;
    out.push({ index: m.index, length: m[0].length, min, max, label: labelFor(step, from, m.index) });
    from = m.index + m[0].length;
  }
  return out;
}

// What the time is for: the words of its clause, such as "Cook the rice in boiling salted water".
function labelFor(step, from, index) {
  let s = step.slice(from, index).split(/[.;]|, then |, and |, uncover and /).pop();
  s = s.replace(/^[\s,]*((meanwhile|then|and),?\s*)*/i, '').replace(/\s*(for|about|for about|over|the last|for the last)?\s*$/i, '').replace(/\s*\bfor( about| the)?$/i, '').trim();
  if (!s) s = step.split(/[.,;]/)[0];
  if (s.length > 44) s = s.split(/, | and /).pop() || s; // the last thing it says to do
  if (s.length > 44) s = s.slice(0, 44).replace(/\s+\S*$/, '') + '…';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function formatDuration(min, max = min) {
  const one = s => {
    if (s < 60) return `${s} sec`;
    const m = Math.round(s / 60);
    if (m < 60) return `${m} min`;
    return `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ''}`;
  };
  return max > min ? (max < 3600 && min >= 60 ? `${Math.round(min / 60)}-${Math.round(max / 60)} min` : `${one(min)}-${one(max)}`) : one(min);
}

// ---------- appliances ----------

export const APPLIANCES = [
  ['oven', '🔥 Oven'], ['hob', '🍳 Hob'], ['airfryer', '💨 Air fryer'], ['blender', '🌀 Blender or food processor'],
];

const OVEN_WORD = /\b(oven|roast|bake)\b/i;
const HOB = /\b(fry|frying pan|simmer|boil|parboil|saucepan|pan|wok|soften|sizzle|sear|brown the|cook the (pasta|rice|noodles|spaghetti|penne|macaroni|fusilli))\b/i;
const BLENDER = /\b(blend|blitz|whizz|food processor|liquidi[sz]e)\b(?! if)/i;

/** Which appliances a recipe's method calls for. */
export function appliancesFor(recipe) {
  const steps = (recipe.steps || []).map(String);
  const out = new Set();
  // "Roast or grill", "bake or fry": there's another way, so the oven isn't essential
  if (steps.some(s => OVEN_WORD.test(s) && !/\b(roast|bake) or \w+/i.test(s))) out.add('oven');
  if (steps.some(s => HOB.test(s))) out.add('hob');
  if (steps.some(s => BLENDER.test(s))) out.add('blender');
  return out;
}

/** Can it be cooked with what you have? An air fryer stands in for the oven where the dish suits it. */
export function canCook(recipe, owned) {
  for (const a of appliancesFor(recipe)) {
    if (owned.includes(a)) continue;
    if (a === 'oven' && owned.includes('airfryer') && ['good', 'dish'].includes(airFryer(recipe)?.fit)) continue;
    return false;
  }
  return true;
}

// ---------- air fryer ----------
// Usual conversion for fresh food: 20C below a normal oven (the same as the fan setting) and about 20% less time.
const TIME_FACTOR = 0.8;
const LONGEST = 60 * 60; // longer than this is a big joint or a covered braise: better in the oven

const OVEN_VERB = /\b(oven|roast|bake|tray)\b/gi;
const OTHER_VERB = /\b(fry|simmer|boil|parboil|soften|brown|cook|steam|rest|stand|stir|sear|sizzle|toast|soak|marinate|chill|poach|wilt|bubble|leave)\b/gi;
const lastIndex = (rx, s) => { let at = -1; for (const m of s.matchAll(rx)) at = m.index; return at; };
/** Is this time spent in the oven? Goes by the cooking word just before it. */
function inOven(step, time) {
  const before = step.slice(0, time.index);
  const oven = lastIndex(OVEN_VERB, before);
  return oven >= 0 && oven > lastIndex(OTHER_VERB, before);
}
const shorter = s => Math.max(60, Math.round((s * TIME_FACTOR) / 60) * 60);

/** The recipe's method for an air fryer: { fit, note, steps, time }, or null if it doesn't use the oven. */
export function airFryer(recipe) {
  const steps = (recipe.steps || []).map(String);
  const oven = steps.flatMap(s => findTimes(s).filter(t => inOven(s, t)));
  const text = steps.join(' ');
  const swap = s => s.replace(/\b(in|to|from) the oven\b/gi, '$1 the air fryer');
  if (!oven.length) {
    // "Cook the oven chips as the packet says"
    return steps.some(s => OVEN_WORD.test(s) && /\bpacket\b/i.test(s) && !/\d{3}C/.test(s)) ? { fit: 'good', note: 'Go by the air fryer times on the packet.', steps: steps.map(swap), time: recipe.time } : null;
  }
  if (oven.some(t => t.max > LONGEST) || steps.some(s => /\bcover\b/i.test(s) && OVEN_WORD.test(s))) {
    return { fit: 'no', note: 'This one is better in the oven: it cooks long and slow, or covered.' };
  }
  const dish = /\b(dish|lasagne|pastry|pizzas?|tart|casserole|ovenproof)\b/i.test(text) || /\b(pie|bake|pizzas?|enchiladas)\b/i.test(recipe.title || '');
  let saved = 0;
  const converted = steps.map(s => {
    let out = s;
    for (const t of findTimes(s).filter(x => inOven(s, x)).reverse()) {
      const min = shorter(t.min), max = Math.max(min, shorter(t.max));
      saved += t.max - max;
      const words = s.slice(t.index, t.index + t.length);
      const time = max > min ? `${min / 60}-${max / 60} minutes` : `${min / 60} ${min === 60 ? 'minute' : 'minutes'}`;
      out = out.slice(0, t.index) + (/\bmore\b/i.test(words) ? time.replace(' ', ' more ') : time) + out.slice(t.index + t.length);
    }
    return swap(out)
      .replace(/\b(heat|preheat) the oven\b/gi, (_, v) => `${v} the air fryer`)
      .replace(/\b(\d{3})C\s*\/\s*(\d{3})C fan\b/gi, (_, a, fan) => `${Math.min(200, Number(fan))}C`)
      .replace(/air fryer to its highest setting with a tray inside/i, 'air fryer to 200C');
  });
  return {
    fit: dish ? 'dish' : 'good',
    note: dish
      ? 'Only if your dish or tray fits with space around it. You may need to cook it in batches.'
      : 'Spread it in one layer, in batches if it’s crowded, and shake or turn it halfway.',
    steps: converted,
    time: Math.max(5, Math.round((recipe.time || 0) - saved / 60)),
  };
}
