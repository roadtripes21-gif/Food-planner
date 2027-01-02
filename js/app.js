// Food planner app: screens, routing and events.
import { RECIPES } from './data/recipes.js';
import { CATALOGUE, FLAGS } from './data/catalogue.js';
import * as store from './store.js';
import {
  parseLine, matchIngredient, formatIngredientQty, recipeFlags, allowedByDiet, recipeCost,
  buildShoppingList, capitalise, defaultCupboard,
} from './ingredients.js';
import { basketFromList, stillToBuy, encodeBasket, pingHelper, sendToHelper, listAsText, ocadoSearchUrl } from './basket.js';
import { importFromUrl, recipeFromText } from './importer.js';
import { fillWeek } from './planner.js';
import { FILTER_GROUPS, matchesFilters, optionCounts } from './filters.js';
import { APPLIANCES, airFryer, canCook, findTimes, formatDuration } from './cooking.js';
import { timers, startDock, refreshTimers, unlockSound } from './dock.js';
import { clock } from './timers.js';
import { parsePairingCode, sendToInbox, subscribe, newId } from './relay.js';

const $app = document.getElementById('app');
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const HELP_URL = 'https://github.com/roadtripes21-gif/Food-planner/blob/main/ocado-helper/README.md';
const AISLE_EMOJI = {
  'Fruit & veg': '🥕', 'Meat & poultry': '🍗', 'Fish': '🐟', 'Dairy & eggs': '🧀', 'Bakery': '🍞',
  'Pasta, rice & grains': '🍝', 'Tins & jars': '🥫', 'Sauces & condiments': '🫙', 'Herbs & spices': '🌿',
  'Baking': '🧁', 'Frozen': '🧊', 'World foods': '🌏', 'Other': '🛍️',
};
const FLAG_LABELS = {
  meat: 'No meat', poultry: 'No chicken / turkey', pork: 'No pork', 'red-meat': 'No red meat',
  fish: 'No fish', shellfish: 'No shellfish', dairy: 'Dairy free', egg: 'Egg free', gluten: 'Gluten free', nuts: 'Nut free',
};

let ui = {
  week: store.planningWeekKey(),
  filter: 'all',
  q: '',
  showSkipped: false,
  facets: new Set(store.get().facets),
  filtersOpen: false,
};

// ---------- helpers ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = v => '£' + (v || 0).toFixed(2);
const S = () => store.get();
const safeImg = u => (typeof u === 'string' && /^https:\/\//i.test(u) ? u : '');

function allRecipes() {
  const s = S();
  return [...s.custom, ...RECIPES.filter(r => !s.hidden.includes(r.id))];
}
// Fits your diet settings and the appliances you have.
const suits = r => allowedByDiet(r, S().settings.exclude, CATALOGUE) && canCook(r, S().settings.appliances);

function recipeById(id) {
  return S().custom.find(r => r.id === id) || RECIPES.find(r => r.id === id) || null;
}
const isCustom = r => !!r && S().custom.some(c => c.id === r.id);
const isFav = id => S().favourites.includes(id);

function dateFor(weekKey, i) {
  const [y, m, d] = weekKey.split('-').map(Number);
  return new Date(y, m - 1, d + i);
}
function weekLabel(key) {
  const d = dateFor(key, 0);
  return `Week of ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}
function isToday(key, i) { return store.ymd(dateFor(key, i)) === store.ymd(new Date()); }

function heroStyle(r) {
  const c = r.colors || ['#d9742b', '#f2b84b'];
  return `background:linear-gradient(135deg,${esc(c[0])},${esc(c[1])})`;
}
function photo(r, cls = 'ph') {
  const img = safeImg(r.image);
  return `<div class="${cls}" style="${heroStyle(r)}">${esc(r.emoji || '🍽️')}${img ? `<img src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}</div>`;
}
function cupboard() { return S().settings.cupboard; }
function costPerHead(r) { return recipeCost(r, r.serves || 2, CATALOGUE, cupboard()) / (r.serves || 2); }

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), 2400);
}

function plannedEntries(key = ui.week) {
  const w = store.week(key);
  return w.days.map((d, i) => d && recipeById(d.id) ? { day: i, recipe: recipeById(d.id), servings: d.servings } : null).filter(Boolean);
}

function currentList(key = ui.week) {
  const w = store.week(key);
  return buildShoppingList(plannedEntries(key), CATALOGUE, { cupboard: cupboard(), have: w.have, extras: w.extras });
}

// ---------- routing ----------
function route() {
  const h = location.hash.replace(/^#\/?/, '') || 'week';
  const [name, ...rest] = h.split('/');
  const arg = decodeURIComponent(rest.join('/'));
  closeSheet();
  const screens = { week: viewWeek, recipes: viewRecipes, recipe: viewRecipe, basket: viewBasket, settings: viewSettings, edit: viewEdit, shop: viewShop, pair: viewPair };
  const fn = screens[name] || viewWeek;
  const tab = name === 'recipe' || name === 'edit' ? 'recipes' : name === 'shop' ? 'basket' : name === 'pair' ? 'settings' : (screens[name] ? name : 'week');
  $app.innerHTML = `<div class="screen s-${tab === 'recipes' && name !== 'recipes' ? name : name in screens ? name : 'week'}${route.keepScroll ? ' still' : ''}">${fn(arg)}</div>${tabs(tab)}`;
  if (!route.keepScroll) window.scrollTo(0, 0);
  route.keepScroll = false;
  after[name]?.(arg);
}
const after = {};
function rerender() { const y = window.scrollY; route.keepScroll = true; route(); window.scrollTo(0, y); }
const go = h => { if (location.hash === h) route(); else location.hash = h; };

function tabs(active) {
  const n = plannedEntries().length;
  const t = [['week', '🗓️', 'Week'], ['recipes', '📖', 'Recipes'], ['basket', '🛒', 'Basket'], ['settings', '⚙️', 'Settings']];
  return `<nav class="tabs" aria-label="Main">${t.map(([k, ic, l]) => `<a href="#/${k}" class="${k === active ? 'on' : ''}" ${k === active ? 'aria-current="page"' : ''}><span class="ic">${ic}</span>${l}${k === 'basket' && n ? `<span class="badge">${n}</span>` : ''}</a>`).join('')}</nav>`;
}

// ---------- WEEK ----------
function viewWeek() {
  const s = S();
  const w = store.week(ui.week);
  const entries = plannedEntries();
  const est = entries.length ? currentList().total : 0;
  const budget = s.settings.budget;
  const welcome = !s.seenWelcome ? `
    <div class="welcome">
      <button class="icon-btn flat x" data-act="dismiss-welcome" aria-label="Dismiss">✕</button>
      <h3>Welcome 👋</h3>
      <ol>
        <li>Tap <b>✨ Fill the week</b> (again to reshuffle), or a day to pick dinners. 🔒 keeps the ones you like.</li>
        <li>Your <b>Basket</b> merges every ingredient and skips the store cupboard.</li>
        <li><b>Send it to Ocado</b> with the helper on your computer, then check out yourself.</li>
      </ol>
    </div>` : '';
  const cards = w.days.map((d, i) => {
    const r = d && recipeById(d.id);
    const date = dateFor(ui.week, i);
    const label = `${DAYS[i]} ${date.getDate()}`;
    const today = isToday(ui.week, i) ? ' today' : '';
    if (!r) return `<button class="card add" data-act="pick-day" data-day="${i}"><span class="dd${today}">${label}</span><b>+</b>Add a dinner</button>`;
    const cost = recipeCost(r, d.servings, CATALOGUE, cupboard());
    return `<div class="cardwrap"><button class="card ${d.locked ? 'locked' : ''}" data-act="day-menu" data-day="${i}">${photo(r)}<div class="b"><div class="dd${today}">${label}</div><h3>${esc(r.title)}</h3><p>${esc(r.time)} min · ${money(cost)} · ${d.servings} ${d.servings === 1 ? 'person' : 'people'}</p></div></button><button class="lock ${d.locked ? 'on' : ''}" data-act="lock" data-day="${i}" aria-pressed="${d.locked ? 'true' : 'false'}" aria-label="${d.locked ? 'Unlock' : 'Lock'} ${DAY_NAMES[i]}">${d.locked ? '🔒' : '🔓'}</button></div>`;
  }).join('');
  return `
    <div class="top"><h1>Our dinners 🍽️</h1>
      <div class="weeknav"><button class="icon-btn" data-act="week-prev" aria-label="Previous week">‹</button><button class="icon-btn" data-act="week-next" aria-label="Next week">›</button></div></div>
    <div class="sub">${weekLabel(ui.week)} · cooking for ${s.settings.servings}${ui.week !== store.planningWeekKey() ? ` · <a href="#" data-act="week-now">back to ${store.planningWeekKey() === store.weekKey() ? 'this' : 'next'} week</a>` : ''}</div>
    ${welcome}
    <div class="nights"><span>Dinners to fill</span><div class="stepper"><button data-act="nights" data-d="-1" aria-label="Fill fewer days">−</button><span id="nights">${s.settings.nights}</span><button data-act="nights" data-d="1" aria-label="Fill more days">+</button></div></div>
    <div class="chips">
      <button class="chip" data-act="autofill">${w.days.some(d => d && !d.locked) ? '🔀 Reshuffle' : '✨ Fill the week'}</button>
      ${entries.length ? `<button class="chip ghost" data-act="clear-week">Clear</button>` : ''}
      ${s.settings.exclude.length ? `<a class="chip ghost" href="#/settings">🚫 ${s.settings.exclude.map(f => FLAG_LABELS[f]?.replace(/^No /, '') || f).slice(0, 3).join(', ')}${s.settings.exclude.length > 3 ? '…' : ''}</a>` : ''}
    </div>
    <div id="wfilters">${filterPanel(ui.facets, ui.weekFiltersOpen, allRecipes().filter(r => suits(r)), '🎛️ Fill the week with…')}</div>
    ${activeFilterChips(ui.facets)}
    ${entries.length ? `<div class="hint">Tap 🔓 to lock a dinner you like. Reshuffle only changes the unlocked ones.</div>` : ''}
    <div class="grid">${cards}</div>
    ${entries.length ? `<div class="tot"><div><span>${entries.length} ${entries.length === 1 ? 'dinner' : 'dinners'} planned</span><span>est. ${money(est)}</span></div>${budget ? `<div><span>Weekly budget ${money(budget)}</span><span class="${est > budget ? 'over' : 'under'}">${est > budget ? money(est - budget) + ' over' : money(budget - est) + ' left'}</span></div>` : ''}</div>` : ''}
    <a class="cta" href="#/basket">${entries.length ? 'Fill my Ocado basket' : 'Plan a dinner to start'}</a>`;
}

after.week = () => {
  document.querySelector('#wfilters details')?.addEventListener('toggle', e => { ui.weekFiltersOpen = e.target.open; });
};

function autofill() {
  const s = S();
  const w = store.week(ui.week);
  const before = w.days.slice();
  // recently planned (last 3 weeks) + recently offered by earlier fills, oldest first
  const past = [-21, -14, -7].flatMap(n => (s.weeks[store.addDays(ui.week, n)]?.days || []).filter(Boolean).map(d => d.id));
  const recent = [...past, ...(s.recent || [])];
  const pool = allRecipes().filter(r => suits(r));
  w.days = fillWeek(w.days, { pool, match: r => matchesFilters(r, ui.facets, CATALOGUE), recent, favourites: s.favourites, custom: s.custom.map(c => c.id), servings: s.settings.servings, nights: s.settings.nights });
  const picked = w.days.filter((d, i) => d && !d.locked && d !== before[i]).map(d => d.id);
  s.recent = [...(s.recent || []), ...picked].slice(-60);
  store.save();
  const locked = w.days.filter(d => d && d.locked).length;
  const wasFull = before.some(d => d && !d.locked);
  const short = s.settings.nights - w.days.filter(Boolean).length;
  if (short > 0) toast(picked.length ? `Only ${picked.length} more ${picked.length === 1 ? 'dinner matches' : 'dinners match'} your filters. Remove a filter to fill the rest` : 'No other dinners match your filters');
  else toast(picked.length ? `${wasFull ? 'Reshuffled' : 'Added'} ${picked.length} ${picked.length === 1 ? 'dinner' : 'dinners'}${locked ? ` · ${locked} locked` : ''}` : locked === 7 ? 'Every day is locked' : `${locked} locked ${locked === 1 ? 'dinner' : 'dinners'} already. Raise the number or unlock one`);
  rerender();
}

function toggleLock(day) {
  const d = store.week(ui.week).days[day];
  if (!d) return;
  d.locked = !d.locked;
  store.save();
  toast(d.locked ? `Locked ${DAY_NAMES[day]} – reshuffles keep it` : `Unlocked ${DAY_NAMES[day]}`);
  rerender();
}

function setDay(day, id, servings) {
  const w = store.week(ui.week);
  // a dinner you choose yourself is locked, so "Fill the week" won't replace it
  w.days[day] = id ? { id, servings: servings || w.days[day]?.servings || S().settings.servings, locked: true } : null;
  store.save();
}

// ---------- RECIPES ----------
function filteredRecipes({ facets = true } = {}) {
  const s = S();
  const q = ui.q.trim().toLowerCase();
  return allRecipes().filter(r => {
    if (facets && !matchesFilters(r, ui.facets, CATALOGUE)) return false;
    if (!suits(r)) return false;
    if (ui.filter === 'fav' && !isFav(r.id)) return false;
    if (ui.filter === 'quick' && r.time > 30) return false;
    if (ui.filter === 'veggie' && !(r.tags || []).some(t => t === 'vegetarian' || t === 'vegan') && recipeFlags(r, CATALOGUE).has('meat')) return false;
    if (ui.filter === 'veggie' && ['meat', 'fish', 'shellfish'].some(f => recipeFlags(r, CATALOGUE).has(f))) return false;
    if (ui.filter === 'mine' && !isCustom(r)) return false;
    if (q) {
      const hay = (r.title + ' ' + (r.tags || []).join(' ') + ' ' + r.ingredients.map(i => i.n).join(' ')).toLowerCase();
      if (!q.split(/\s+/).every(w => hay.includes(w))) return false;
    }
    return true;
  });
}

function recipeGrid(list, act = 'open-recipe') {
  if (!list.length) return `<div class="empty"><div class="big">🥄</div><h3>Nothing here yet</h3><p>Try another filter, or add your own recipe.</p></div>`;
  return `<div class="grid three">${list.map(r => `<button class="card mini" data-act="${act}" data-id="${esc(r.id)}">${photo(r)}${isFav(r.id) ? '<span class="fav">♥</span>' : ''}<div class="b"><h3>${esc(r.title)}</h3><p>${esc(r.time)} min · ${money(costPerHead(r))}/head</p></div></button>`).join('')}</div>`;
}

// The fold-out "More filters" menu. `base` = recipes before these filters, for the counts.
function filterPanel(selected, open, base, title = '🎛️ More filters') {
  const counts = optionCounts(base, selected, CATALOGUE);
  const n = selected.size;
  return `<details class="filters" ${open ? 'open' : ''}>
    <summary><span>${title}</span>${n ? `<span class="fcount">${n} on</span>` : ''}<span class="chev">⌄</span></summary>
    ${FILTER_GROUPS.map(g => `<div class="fgroup"><div class="flabel">${esc(g.label)}</div><div class="fchips">${g.options.map(([id, label]) => {
      const on = selected.has(id);
      const c = counts[id] || 0;
      return (c || on) ? `<button class="chip ${on ? 'on' : ''}" data-facet="${id}" aria-pressed="${on}">${esc(label)} <small>${c}</small></button>` : '';
    }).join('')}</div></div>`).join('')}
    ${n ? `<div class="btns" style="padding:4px 0 0"><button class="btn sm soft" data-facet-clear="1">Clear filters</button></div>` : ''}
  </details>`;
}
function activeFilterChips(selected) {
  if (!selected.size) return '';
  const labels = Object.fromEntries(FILTER_GROUPS.flatMap(g => g.options));
  return `<div class="chips">${[...selected].map(id => `<button class="chip on" data-facet="${id}" aria-label="Remove filter">${esc(labels[id] || id)} ✕</button>`).join('')}</div>`;
}

function filterChips() {
  const f = [['all', 'All'], ['fav', '♥ Favourites'], ['quick', '⏱ Quick'], ['veggie', '🌱 Veggie'], ['mine', '✍️ Mine']];
  return `<div class="chips">${f.map(([k, l]) => `<button class="chip ${ui.filter === k ? 'on' : ''}" data-act="filter" data-f="${k}">${l}</button>`).join('')}</div>`;
}

function viewRecipes() {
  const list = filteredRecipes();
  const hiddenBySettings = allRecipes().filter(r => !suits(r)).length;
  return `
    <div class="top"><h1>Recipes 📖</h1></div>
    <div class="sub">${allRecipes().length} recipes${hiddenBySettings ? ` · ${hiddenBySettings} hidden by your <a href="#/settings">diet and kitchen settings</a>` : ''}</div>
    <div class="btns" style="padding-bottom:12px"><a class="btn sm" href="#/edit/new">＋ Add your own</a><button class="btn sm alt" data-act="import">🔗 Import from web</button></div>
    <label class="search"><span class="sr">Search recipes</span><input class="input" type="search" id="q" placeholder="Search recipes or ingredients" value="${esc(ui.q)}" autocomplete="off"></label>
    ${filterChips()}
    <div id="rfilters">${filterPanel(ui.facets, ui.filtersOpen, filteredRecipes({ facets: false }))}</div>
    ${activeFilterChips(ui.facets)}
    <div class="hint" style="padding-top:2px">${list.length} ${list.length === 1 ? 'recipe' : 'recipes'}</div>
    <div id="rgrid">${recipeGrid(list)}</div>`;
}
after.recipes = () => {
  document.querySelector('#rfilters details')?.addEventListener('toggle', e => { ui.filtersOpen = e.target.open; });
  const q = document.getElementById('q');
  q?.addEventListener('input', () => { ui.q = q.value; document.getElementById('rgrid').innerHTML = recipeGrid(filteredRecipes()); });
};

// ---------- RECIPE DETAIL ----------
let detail = { servings: null, id: null };
function viewRecipe(id) {
  const r = recipeById(id);
  if (!r) return `<div class="empty"><div class="big">🤷</div><h3>Recipe not found</h3><p><a href="#/recipes">Back to recipes</a></p></div>`;
  if (detail.id !== id) detail = { id, servings: S().settings.servings, done: new Set() };
  const servings = detail.servings;
  const factor = servings / (r.serves || 2);
  const flags = recipeFlags(r, CATALOGUE);
  const blocked = S().settings.exclude.filter(f => flags.has(f));
  const cup = new Set(cupboard());
  const ings = r.ingredients.map(i => {
    const key = i.key || matchIngredient(i.n, CATALOGUE);
    const qty = formatIngredientQty(i.q == null ? null : i.q * factor, i.u);
    const isCup = key && cup.has(key);
    return `<div class="ing ${isCup ? 'cup' : ''}"><span>${esc(capitalise(i.n))}${i.prep ? `<small>${esc(i.prep)}</small>` : ''}</span><i>${esc(qty || (i.q == null ? 'to taste' : ''))}${isCup ? ' · 🏠' : ''}</i></div>`;
  }).join('');
  const af = airFryer(r);
  const useAir = cookingInAirFryer(r, af);
  const method = useAir ? af.steps : r.steps;
  const steps = method.map((s, n) => `<div class="step ${detail.done.has(n) ? 'done' : ''}"><button class="num" data-act="step-done" data-n="${n}" aria-pressed="${detail.done.has(n)}" aria-label="Step ${n + 1} done">${detail.done.has(n) ? '✓' : n + 1}</button><div><p>${esc(s)}</p>${stepTimers(r, s, n)}</div></div>`).join('');
  const mins = useAir ? af.time : r.time;
  const meal = timers.forStep(r.id, 'meal', 0);
  const cost = recipeCost(r, servings, CATALOGUE, cupboard());
  let src = '';
  try { if (r.source) src = new URL(r.source).hostname.replace(/^www\./, ''); } catch {}
  return `
    <button class="icon-btn back" data-act="back" aria-label="Back">‹</button>
    <div class="rcols"><div class="rside">
    <div class="rhero ph" style="${heroStyle(r)}">${esc(r.emoji || '🍽️')}${safeImg(r.image) ? `<img src="${esc(safeImg(r.image))}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}
      <button class="icon-btn fav" data-act="fav" data-id="${esc(r.id)}" aria-label="${isFav(r.id) ? 'Remove from favourites' : 'Add to favourites'}">${isFav(r.id) ? '♥' : '♡'}</button></div>
    <div class="rtitle"><h2>${esc(r.title)}</h2>${r.description ? `<p>${esc(r.description)}</p>` : ''}</div>
    <div class="tags">${(r.tags || []).slice(0, 5).map(t => `<span class="tag">${esc(t)}</span>`).join('')}${blocked.map(f => `<span class="tag warn">⚠ ${esc(FLAG_LABELS[f] ? 'contains ' + f : f)}</span>`).join('')}</div>
    <div class="stats"><div class="stat"><b>${esc(mins)}</b>minutes</div><div class="stat"><b>${esc(r.kcal) || '–'}</b>kcal / serving</div><div class="stat"><b>${money(cost / servings)}</b>per head</div></div>
    <div class="btns"><button class="btn" data-act="add-to-week" data-id="${esc(r.id)}">＋ Add to week</button></div>
    <div class="sec">Ingredients <div class="stepper"><button data-act="serv" data-d="-1" aria-label="Fewer">−</button>${servings} ${servings === 1 ? 'person' : 'people'}<button data-act="serv" data-d="1" aria-label="More">+</button></div></div>
    <div class="list">${ings}</div>
    <div class="hint" style="padding-top:8px">🏠 = in your store cupboard, so it won't go in the basket.</div>
    </div><div class="rmain">
    <div class="sec">Method</div>
    ${airFryerChoice(r, af, useAir)}
    <div class="mealtimer">${meal ? `<span>⏱ Whole meal <b data-clock="${meal.id}">${clock(timers.left(meal))}</b></span><small>Pause or stop it in the timer panel</small>` : `<button class="btn" data-act="meal-start" data-id="${esc(r.id)}" data-min="${esc(mins)}">▶ Start cooking · ${esc(mins)} min</button><small>Times the whole meal. Each step has its own timer too.</small>`}</div>
    <div class="list">${steps || '<div class="step">No method added yet.</div>'}</div>
    ${src ? `<div class="hint" style="padding-top:10px">From <a href="${esc(r.source)}" target="_blank" rel="noopener noreferrer">${esc(src)}</a></div>` : ''}
    <div class="btns" style="padding-top:16px">
      ${isCustom(r) ? `<a class="btn alt" href="#/edit/${encodeURIComponent(r.id)}">✏️ Edit</a><button class="btn danger" data-act="delete-recipe" data-id="${esc(r.id)}">Delete</button>`
        : `<button class="btn alt" data-act="copy-recipe" data-id="${esc(r.id)}">✏️ Copy &amp; edit</button><button class="btn soft" data-act="hide-recipe" data-id="${esc(r.id)}">Hide from library</button>`}
    </div></div></div>`;
}

// ---------- COOKING: timers and air fryer ----------
function cookingInAirFryer(r, af) {
  const own = S().settings.appliances;
  if (!own.includes('airfryer') || !af?.steps) return false;
  return !own.includes('oven') || S().settings.cookWith === 'airfryer';
}
function airFryerChoice(r, af, useAir) {
  if (!af) return '';
  const own = S().settings.appliances;
  if (!own.includes('airfryer')) return af.fit === 'good' ? '<div class="hint">💨 This suits an air fryer. Got one? <a href="#/settings">Add it in Settings</a> to see timings.</div>' : '';
  if (!af.steps) return `<div class="hint">💨 ${esc(af.note)}</div>`;
  const opt = (on, v, l, m) => `<button class="${on ? 'on' : ''}" data-act="cook-with" data-with="${v}" aria-pressed="${on}">${l}<small>${esc(m)} min</small></button>`;
  return `${own.includes('oven') ? `<div class="seg">${opt(!useAir, 'oven', '🔥 Oven', r.time)}${opt(useAir, 'airfryer', '💨 Air fryer', af.time)}</div>` : ''}
    ${useAir ? `<div class="hint">Suggested timings, worked out from the oven ones. ${esc(af.note)} Air fryers vary, so check early, and make sure meat is cooked through with no pink.</div>` : ''}`;
}
function stepTimers(r, text, n) {
  const times = findTimes(text);
  if (!times.length) return '';
  return `<div class="stimers">${times.map((t, k) => {
    const on = timers.forStep(r.id, n, k);
    if (on) return `<span class="tchip on">${on.state === 'waiting' ? 'Starts in' : on.state === 'ready' ? 'Start now ·' : on.state === 'paused' ? '❚❚' : '⏱'} <span data-clock="${on.id}">${clock(timers.left(on))}</span></span>`;
    const data = `data-id="${esc(r.id)}" data-n="${n}" data-k="${k}"`;
    return `<span class="tchip"><button data-act="timer-start" ${data}>▶ ${formatDuration(t.min, t.max)}</button><button data-act="timer-later" ${data} aria-label="Start this timer later">Later</button></span>`;
  }).join('')}</div>`;
}
// The timer behind a button in the method, using whichever version (oven or air fryer) is showing.
function timerFor(d) {
  const r = recipeById(d.id);
  const af = airFryer(r);
  const t = findTimes((cookingInAirFryer(r, af) ? af.steps : r.steps)[+d.n])[+d.k];
  return { recipe: r.id, step: +d.n, n: +d.k, label: t.label, title: r.title, total: t.min * 1000 };
}
function laterSheet(spec) {
  const length = formatDuration(spec.total / 1000);
  const others = timers.list().filter(t => t.state === 'running').sort((a, b) => (a.step === 'meal') - (b.step === 'meal'));
  const mins = ms => Math.max(1, Math.round(ms / 60000));
  const options = others.flatMap(t => {
    const together = timers.delayToFinishWith(t, spec.total);
    return [
      together >= 30000 ? `<button data-delay="${together}"><span class="e">🍽️</span><span>Ready at the same time as “${esc(t.label)}”<small>Reminds you to start in ${mins(together)} min</small></span></button>` : '',
      t.step === 'meal' ? '' : `<button data-delay="${timers.left(t)}"><span class="e">➡️</span><span>When “${esc(t.label)}” is done<small>In ${mins(timers.left(t))} min</small></span></button>`,
    ];
  }).join('');
  openSheet(`
    <h2>Start this later</h2><div class="sub">${esc(spec.label)} · ${length}</div>
    ${options ? `<div class="menu">${options}</div>` : '<div class="hint">Start another timer first, such as the roast, and you can line this one up to finish with it.</div>'}
    <form class="addline" id="later-form"><input class="input" id="later-min" type="number" inputmode="numeric" min="1" max="600" placeholder="Or remind me in … minutes" aria-label="Minutes from now" required><button class="btn" type="submit">Set</button></form>`, el => {
    const set = delay => { timers.add({ ...spec, delay }); closeSheet(); refreshTimers(); toast(`I'll remind you in ${mins(delay)} min`); };
    el.addEventListener('click', e => { const b = e.target.closest('[data-delay]'); if (b) set(+b.dataset.delay); });
    el.querySelector('#later-form').addEventListener('submit', e => { e.preventDefault(); set(+el.querySelector('#later-min').value * 60000); });
  });
}

// ---------- EDIT / NEW ----------
let draft = null;
function blankDraft() {
  return { id: null, title: '', emoji: '🍽️', colors: randomColors(), time: 30, serves: 2, kcal: null, tags: [], description: '', image: '', ingredients: [], steps: [], source: '' };
}
const PALETTES = [['#d9742b', '#f2b84b'], ['#c8472f', '#f08a4b'], ['#2f7d4f', '#8cc56b'], ['#8a5a3b', '#d6a77a'], ['#a8322d', '#e8794a'], ['#c2891a', '#f0d060'], ['#5b3a29', '#b9805a'], ['#6c4f8c', '#c9a0dc']];
function randomColors() { return PALETTES[Math.floor(Math.random() * PALETTES.length)]; }
const ingToLine = i => [formatIngredientQty(i.q, i.u), i.n].filter(Boolean).join(' ') + (i.prep ? `, ${i.prep}` : '');

function viewEdit(id) {
  if (!draft || (id !== 'draft' && draft.id !== id)) {
    if (id === 'new' || id === 'draft') draft = draft && id === 'draft' ? draft : blankDraft();
    else {
      const r = recipeById(id);
      if (!r) return `<div class="empty"><h3>Recipe not found</h3></div>`;
      draft = JSON.parse(JSON.stringify(r));
    }
  }
  const d = draft;
  return `
    <button class="icon-btn back" data-act="back" aria-label="Back">‹</button>
    <div class="top" style="padding-left:72px"><h1>${d.id ? 'Edit recipe' : 'New recipe'}</h1></div>
    <div class="sub" style="padding-left:72px">${d.source ? 'Imported – check it looks right' : 'Your own recipe'}</div>
    <form id="edit" autocomplete="off">
      <label class="field"><span>Name</span><input class="input" name="title" required value="${esc(d.title)}" placeholder="e.g. Nan's shepherd's pie"></label>
      <div class="field-row">
        <label class="field"><span>Emoji</span><input class="input" name="emoji" value="${esc(d.emoji)}" maxlength="4"></label>
        <label class="field"><span>Minutes</span><input class="input" name="time" type="number" min="1" max="1440" value="${esc(d.time)}"></label>
        <label class="field"><span>Serves</span><input class="input" name="serves" type="number" min="1" max="20" value="${esc(d.serves)}"></label>
      </div>
      <label class="field"><span>Short description (optional)</span><input class="input" name="description" value="${esc(d.description)}"></label>
      <label class="field"><span>Ingredients – one per line, e.g. "500g beef mince"</span><textarea class="input" name="ingredients" id="ingtext" rows="8" placeholder="500g beef mince&#10;1 onion, chopped&#10;2 cloves garlic&#10;1 x 400g tin chopped tomatoes">${esc(d.ingredients.map(i => i.raw && !i.edited ? i.raw : ingToLine(i)).join('\n'))}</textarea></label>
      <div class="hint">How we read them: <span class="ok">✓</span> priced & sorted into aisles, <span class="unk-mark">?</span> unknown item (still goes on the list).</div>
      <div class="list preview" id="ingprev"></div>
      <label class="field" style="margin-top:8px"><span>Method – one step per line</span><textarea class="input" name="steps" rows="7">${esc(d.steps.join('\n'))}</textarea></label>
      <div class="field-row" style="grid-template-columns:1fr 1fr">
        <label class="field"><span>Calories per serving</span><input class="input" name="kcal" type="number" min="0" value="${esc(d.kcal ?? '')}"></label>
        <label class="field"><span>Tags (comma separated)</span><input class="input" name="tags" value="${esc((d.tags || []).join(', '))}" placeholder="quick, pasta"></label>
      </div>
      <label class="field"><span>Photo web address (optional)</span><input class="input" name="image" type="url" value="${esc(d.image)}" placeholder="https://…"></label>
      <div class="btns" style="padding-top:14px"><button class="btn block" type="submit">Save recipe</button></div>
    </form>`;
}
after.edit = () => {
  const ta = document.getElementById('ingtext');
  const prev = document.getElementById('ingprev');
  const show = () => {
    const lines = ta.value.split('\n').map(l => l.trim()).filter(Boolean);
    prev.innerHTML = lines.map(l => {
      const p = parseLine(l);
      const key = matchIngredient(p.n, CATALOGUE);
      return `<div class="ing"><span>${key ? '<span class="ok">✓</span>' : '<span class="unk-mark">?</span>'} ${esc(key ? capitalise(key) : p.n || l)}</span><i>${esc(formatIngredientQty(p.q, p.u) || 'to taste')}</i></div>`;
    }).join('') || '<div class="ing"><span class="hint" style="padding:0">Your ingredients will show here.</span></div>';
  };
  ta.addEventListener('input', show);
  show();
  document.getElementById('edit').addEventListener('submit', e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const d = draft;
    d.title = String(f.get('title')).trim().slice(0, 120) || 'My recipe';
    d.emoji = String(f.get('emoji')).trim().slice(0, 4) || '🍽️';
    d.time = Math.max(1, Math.min(1440, parseInt(f.get('time'), 10) || 30));
    d.serves = Math.max(1, Math.min(20, parseInt(f.get('serves'), 10) || 2));
    d.description = String(f.get('description')).trim().slice(0, 240);
    d.kcal = parseInt(f.get('kcal'), 10) || null;
    d.tags = String(f.get('tags')).split(',').map(t => t.trim().toLowerCase()).filter(Boolean).slice(0, 10);
    const img = String(f.get('image')).trim();
    d.image = safeImg(img);
    d.ingredients = String(f.get('ingredients')).split('\n').map(l => l.trim()).filter(Boolean).slice(0, 80).map(l => {
      const p = parseLine(l);
      const key = matchIngredient(p.n, CATALOGUE);
      return { q: p.q, u: p.u, n: (p.n || l).slice(0, 120), prep: p.prep.slice(0, 120), ...(key ? { key } : {}), raw: l.slice(0, 200) };
    });
    d.steps = String(f.get('steps')).split('\n').map(l => l.trim().replace(/^(step\s*)?\d+[.):]\s*/i, '')).filter(Boolean).slice(0, 40);
    if (!d.tags.includes('mine') && !d.source) d.tags.push('mine');
    store.update(s => {
      if (d.id && s.custom.some(c => c.id === d.id)) s.custom = s.custom.map(c => (c.id === d.id ? d : c));
      else { d.id = 'my-' + Date.now().toString(36); s.custom.unshift(d); }
    });
    const id = d.id;
    draft = null;
    toast('Recipe saved');
    history.replaceState(null, '', `#/recipe/${encodeURIComponent(id)}`);
    route();
  });
};

// ---------- BASKET ----------
const BRANDS = [['', 'Any brand'], ['M&S', 'M&S'], ['Ocado', "Ocado's own"]];
const choosing = () => S().settings.choosing;
const ownBrand = key => choosing().items[key]?.brand || '';
// What to search Ocado for: your chosen brand for this item (or for everything), then the item.
function searchTerm(i) {
  const brand = choosing().items[i.key]?.brand ?? choosing().brand;
  return `${brand} ${i.search || i.name}`.trim();
}
function choosingSummary() {
  const c = choosing();
  return [c.brand ? `${BRANDS.find(b => b[0] === c.brand)?.[1] || c.brand} first` : 'any brand', c.value ? 'best value' : "Ocado's top result", c.noOrganic ? 'no organic' : ''].filter(Boolean).join(', ');
}

function viewBasket() {
  const entries = plannedEntries();
  const w = store.week(ui.week);
  if (!entries.length && !w.extras.length) {
    return `<div class="top"><h1>Shopping basket 🛒</h1></div><div class="sub">${weekLabel(ui.week)}</div>
      <div class="empty"><div class="big">🧺</div><h3>Your basket is empty</h3><p>Plan some dinners and every ingredient lands here, merged and priced.</p><p style="margin-top:14px"><a class="btn" href="#/week">Plan the week</a></p></div>
      ${extrasBox()}`;
  }
  const list = currentList();
  const buy = stillToBuy(list, w.got);
  const ticked = list.items.length - buy.items.length;
  const budget = S().settings.budget;
  let aisle = '';
  let html = '';
  for (const i of list.items) {
    if (i.aisle !== aisle) {
      if (aisle) html += '</div></section>';
      aisle = i.aisle;
      html += `<section class="block"><div class="sec">${esc(aisle)} <span class="aisle-emoji">${AISLE_EMOJI[aisle] || ''}</span></div><div class="list">`;
    }
    const got = w.got.includes(i.key);
    const detailBits = [i.display, i.isExtra && !i.recipes.length ? 'extra' : i.recipes.join(', ')].filter(Boolean).join(' · ');
    html += `<div class="row ${got ? 'got' : ''}">
      <button class="tick ${got ? 'on' : ''}" data-act="got" data-key="${esc(i.key)}" aria-label="Tick off ${esc(i.name)}">${got ? '✓' : ''}</button>
      <div class="n">${esc(i.name)}${i.packs > 1 ? ` <span class="tag">×${i.packs}</span>` : ''}${ownBrand(i.key) ? ` <span class="tag">${esc(ownBrand(i.key))}</span>` : ''}<small>${esc(detailBits)}</small></div>
      <div class="p ${i.price == null ? 'unk' : ''}">${i.price == null ? '–' : money(i.price)}</div>
      <button class="more" data-act="item-menu" data-key="${esc(i.key)}" aria-label="Options for ${esc(i.name)}">⋯</button></div>`;
  }
  if (aisle) html += '</div></section>';
  const skipped = list.skipped.length ? `
    <div class="sec">Skipped <small><button class="chip ghost" data-act="toggle-skipped">${ui.showSkipped ? 'Hide' : 'Show'} ${list.skipped.length}</button></small></div>
    ${ui.showSkipped ? `<div class="list">${list.skipped.map(i => `<div class="row"><div class="n" style="color:var(--muted)">${esc(i.name)}<small>${i.skipReason === 'have' ? 'Already have it this week' : '🏠 Store cupboard'}${i.display ? ' · ' + esc(i.display) : ''}</small></div><button class="btn sm soft" data-act="unskip" data-key="${esc(i.key)}" data-reason="${i.skipReason}">Add back</button></div>`).join('')}</div>` : ''}` : '';
  return `
    <div class="top"><h1>Shopping basket 🛒</h1></div>
    <div class="sub">${list.items.length} items · ${entries.length} ${entries.length === 1 ? 'dinner' : 'dinners'} · ${weekLabel(ui.week).replace('Week of', 'week of')}</div>
    ${list.items.length ? `<div class="hint">Tick anything you already have. Only unticked items go to Ocado.${ticked ? ` <button class="chip ghost" data-act="shop-reset">Untick all ${ticked}</button>` : ''}</div>` : ''}
    <div class="bcols"><div class="blocks">${html || '<div class="empty"><p>Everything is in your cupboard already!</p></div>'}</div><div class="bside">
    ${extrasBox()}
    ${skipped}
    <div class="tot">
      <div><span>Items to buy</span><span>${buy.items.length}</span></div>
      ${ticked ? `<div><span>Ticked, not being sent</span><span>${ticked}</span></div>` : ''}
      ${buy.unpriced ? `<div><span>Items without a price</span><span>${buy.unpriced}</span></div>` : ''}
      <div><span>Skipped (cupboard / have)</span><span>${list.skipped.length}</span></div>
      <div><span>Duplicates merged</span><span>${list.merged}</span></div>
      ${budget ? `<div><span>Budget ${money(budget)}</span><span class="${buy.total > budget ? 'over' : 'under'}">${buy.total > budget ? money(buy.total - budget) + ' over' : money(budget - buy.total) + ' left'}</span></div>` : ''}
      <div class="big"><span>Total</span><span>≈ ${money(buy.total)}</span></div>
    </div>
    <div class="hint">Prices are rough guides based on typical Ocado own-brand packs. Ocado shows the real total at checkout.</div>
    </div></div>
    <button class="cta" data-act="send" ${buy.items.length ? '' : 'disabled'}>${ticked && !buy.items.length ? 'Everything is ticked' : ticked ? `Send ${buy.items.length} ${buy.items.length === 1 ? 'item' : 'items'} to Ocado` : 'Send it to Ocado'}</button>`;
}
function extrasBox() {
  return `<div class="sec">Anything else? <small>milk, bread…</small></div>
    <form class="addline" id="extra-form"><input class="input" id="extra" list="cat-list" placeholder="Add an item" autocomplete="off" maxlength="80"><button class="btn" type="submit">Add</button></form>
    <datalist id="cat-list">${Object.keys(CATALOGUE).map(k => `<option value="${esc(capitalise(k))}">`).join('')}</datalist>`;
}
after.basket = () => {
  document.getElementById('extra-form')?.addEventListener('submit', e => {
    e.preventDefault();
    const v = document.getElementById('extra').value.trim();
    if (!v) return;
    store.week(ui.week).extras.push({ name: v.slice(0, 80), packs: 1 });
    store.save();
    toast(`Added ${v}`);
    rerender();
  });
};


// ---------- SHOP ON THIS PHONE ----------
// Step through the basket: each item opens an Ocado search (in the Ocado app if it handles links),
// you add it there, come back and tap "Added". Progress is saved per week in w.got.
function viewShop() {
  const w = store.week(ui.week);
  const list = currentList();
  const items = list.items;
  if (!items.length) return `<button class="icon-btn back" data-act="back" aria-label="Back">‹</button><div class="empty" style="padding-top:90px"><div class="big">🧺</div><h3>Nothing to add</h3><p><a href="#/week">Plan some dinners first</a></p></div>`;
  const done = items.filter(i => w.got.includes(i.key)).length;
  const cur = items.find(i => !w.got.includes(i.key));
  const pct = Math.round((done / items.length) * 100);
  const card = cur ? `
    <div class="shopcard">
      <div class="dd">${esc(cur.aisle)} ${AISLE_EMOJI[cur.aisle] || ''}</div>
      <h2>${esc(cur.name)}</h2>
      <p>${esc([cur.display ? 'Need ' + cur.display : '', cur.packLabel ? 'about ' + cur.packLabel : ''].filter(Boolean).join(' · '))}</p>
      ${cur.packs > 1 ? `<div class="packs">Add <b>${cur.packs}</b></div>` : ''}
      ${cur.recipes.length ? `<p class="for">For ${esc(cur.recipes.join(', '))}</p>` : ''}
      <a class="btn block big" href="${esc(ocadoSearchUrl(searchTerm(cur)))}" target="_blank" rel="noopener" data-act="shop-open">🔎 Find “${esc(searchTerm(cur))}” on Ocado</a>
      <div class="btns" style="padding:10px 0 0">
        <button class="btn ok" data-act="shop-added" data-key="${esc(cur.key)}">✓ Added</button>
        <button class="btn soft" data-act="shop-skip" data-key="${esc(cur.key)}">Have it</button>
      </div>
      <button class="linkish" data-act="shop-copy" data-text="${esc(searchTerm(cur))}">Copy name (to paste into Ocado's search)</button>
    </div>` : `
    <div class="shopcard donecard"><div class="big">🎉</div><h2>All ${items.length} items done</h2>
      <p>Open your Ocado trolley to check it and book a slot.</p>
      <a class="btn block big" href="https://www.ocado.com/" target="_blank" rel="noopener">Go to Ocado</a>
      <button class="linkish" data-act="shop-reset">Start again</button></div>`;
  const rows = items.map(i => {
    const got = w.got.includes(i.key);
    return `<div class="row ${got ? 'got' : ''} ${cur && cur.key === i.key ? 'now' : ''}">
      <button class="tick ${got ? 'on' : ''}" data-act="got" data-key="${esc(i.key)}" aria-label="Mark ${esc(i.name)}">${got ? '✓' : ''}</button>
      <div class="n">${esc(i.name)}${i.packs > 1 ? ` <span class="tag">×${i.packs}</span>` : ''}<small>${esc(i.display || '')}</small></div>
      <a class="more" href="${esc(ocadoSearchUrl(searchTerm(i)))}" target="_blank" rel="noopener" aria-label="Find ${esc(i.name)} on Ocado">↗</a></div>`;
  }).join('');
  return `
    <button class="icon-btn back" data-act="back" aria-label="Back">‹</button>
    <div class="top" style="padding-left:72px"><h1>Add to Ocado</h1></div>
    <div class="sub" style="padding-left:72px">${done} of ${items.length} done · on this phone</div>
    <div class="progress"><span style="width:${pct}%"></span></div>
    ${card}
    <div class="hint">Tip: install the Ocado app and sign in once. Links open in the app if your phone is set to; otherwise they open in your browser, where you stay signed in. Come back here after each item.</div>
    <div class="sec">All items <small>tap ↗ to jump to any one</small></div>
    <div class="list">${rows}</div>`;
}


// ---------- HOME COMPUTER (encrypted relay) ----------
function homePairing() {
  const code = S().settings.homeCode;
  if (!code) return null;
  try { return parsePairingCode(code); } catch { return null; }
}

function viewPair(code) {
  let ok = true, msg = '';
  try { parsePairingCode(code); } catch (e) { ok = false; msg = e.message; }
  return `
    <div class="top"><h1>Pair with your computer 🏠</h1></div>
    <div class="sub">So this phone can send baskets to the Ocado helper at home.</div>
    ${ok ? `<div class="welcome"><h3>Pair this phone?</h3>
      <p class="hint" style="padding:0 0 12px">Only do this with a link from your own computer's helper. Once paired, "Send it to Ocado" can fill your trolley at home from anywhere. Your Ocado login never leaves that computer.</p>
      <div class="btns" style="padding:0"><button class="btn" data-act="pair-yes" data-code="${esc(code)}">Pair this phone</button><a class="btn soft" href="#/settings">Cancel</a></div></div>`
    : `<div class="empty"><div class="big">🤔</div><h3>That pairing link didn't work</h3><p>${esc(msg)}</p></div>`}`;
}

// Listen for status replies to message `ref` over one streaming connection.
// onStatus returns true to stop. Gives up after `ms`.
function listenStatus(pairing, ref, since, ms, onStatus) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  let stopped = false;
  const done = subscribe(pairing, since, async m => {
    if (stopped || m.t !== 'status' || m.ref !== ref) return;
    if (await onStatus(m)) { stopped = true; ctrl.abort(); }
  }, { signal: ctrl.signal }).catch(() => {}).finally(() => clearTimeout(timer));
  return { stop: () => { stopped = true; ctrl.abort(); }, done };
}

// Ask the computer if it's there. Resolves true/false within ~20s.
async function pingHome(pairing) {
  const id = newId();
  const since = Math.floor(Date.now() / 1000) - 5;
  let ok = false;
  const l = listenStatus(pairing, id, since, 25000, m => { if (m.state === 'pong') { ok = true; return true; } });
  try { await sendToInbox(pairing, { t: 'ping', id, ts: Date.now() }, { timeoutMs: 15000 }); }
  catch (e) { l.stop(); if (e.code === 'offline') return false; throw e; }
  await l.done;
  return ok;
}

// Sends a basket, or `swap: { basket: id, keys, count }` to swap some of what an earlier one added.
async function sendHome(el, basket, swap = null) {
  const pairing = homePairing();
  const box = el.querySelector('#code-box');
  const show = (icon, title, sub = '') => { box.innerHTML = `<div class="welcome homestatus"><h3>${icon} ${esc(title)}</h3>${sub ? `<p class="hint" style="padding:0">${sub}</p>` : ''}</div>`; box.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); };
  const spin = '<span class="spinner dark"></span>';
  const id = newId();
  const since = Math.floor(Date.now() / 1000) - 5;
  let heard = false;
  const doing = () => (swap ? `Your computer is swapping ${swap.count} ${swap.count === 1 ? 'item' : 'items'}…` : '');
  show(spin, 'Sending to your computer…');
  const l = listenStatus(pairing, id, since, 30 * 60 * 1000, m => {
    if (!document.body.contains(box)) return true;
    heard = true;
    if (m.state === 'received') show(spin, doing() || `Your computer is adding ${m.total} items…`, 'You can close this; it carries on without you.');
    else if (m.state === 'progress') show(spin, `Added ${m.done} of ${m.total}…`, 'You can close this; it carries on without you.');
    else if (m.state === 'login') show('🔑', 'Your computer needs you to log in to Ocado', 'Log in in the browser window on your computer. It waits 10 minutes, then gives up.');
    else if (m.state === 'paused') show('⏸️', m.prompt ? 'Ocado is asking you something' : 'Paused on your computer', `${m.prompt ? `It says “${esc(m.prompt)}”. Answer it in the Ocado window on your computer, then press` : 'To carry on, press'} <b>Continue</b> at the bottom of that window.`);
    else if (m.state === 'error') { show('⚠️', 'Something went wrong', esc(m.error || 'Unknown error')); return true; }
    else if (m.state === 'done') {
      const missing = [...(m.notFound || []), ...(m.failed || [])];
      const bullets = rows => rows.map(r => `<br>• ${esc(r)}`).join('');
      const canSwap = m.dearer?.length > 0 && m.dearerKeys?.length === m.dearer.length;
      const dearer = !m.dearer?.length ? '' : `<b>Your preferred brand cost £${Number(m.dearerTotal).toFixed(2)} more</b> across ${m.dearerCount} ${m.dearerCount === 1 ? 'item' : 'items'}.`
        + (canSwap ? ' Tick any you want to swap for the cheaper one.</p><div class="swaps">' + m.dearer.map((t, i) => `<label><input type="checkbox" value="${Number(m.dearerKeys[i])}"><span>${esc(t)}</span></label>`).join('')
          + '</div><button class="btn block" data-swap disabled>Tick any to swap</button><p class="hint" style="padding:12px 0 0">' : bullets(m.dearer) + '<br><br>');
      show('✅', m.swapped ? `Swapped ${m.swapped.length} ${m.swapped.length === 1 ? 'item' : 'items'}` : `Done: ${m.added} of ${m.total} items are in your trolley`, (m.swapped?.length ? bullets(m.swapped).slice(4) + '<br><br>' : '') + (m.notSwapped?.length ? `<b>Not swapped:</b>${bullets(m.notSwapped)}<br><br>` : '') + dearer + [
        m.notes?.length && `<b>Worth checking:</b>${bullets(m.notes)}`,
        m.more > 0 && `The full list (${Number(m.more)} more) is in the Ocado window on your computer.`,
        missing.length ? `<b>Couldn't add:</b> ${esc(missing.join(', '))}. Use "Add on this phone" for those.` : 'Open Ocado to check your trolley and book a slot.',
      ].filter(Boolean).join('<br><br>'));
      const go = box.querySelector('[data-swap]');
      if (go) {
        const ticked = () => [...box.querySelectorAll('.swaps input:checked')].map(i => Number(i.value));
        box.querySelector('.swaps').addEventListener('change', () => {
          const n = ticked().length;
          go.disabled = !n;
          go.textContent = n ? `Confirm: swap ${n} ${n === 1 ? 'item' : 'items'}` : 'Tick any to swap';
        });
        go.addEventListener('click', () => { const keys = ticked(); sendHome(el, basket, { basket: swap?.basket || id, keys, count: keys.length }); });
      }
      return true;
    }
  });
  try { await sendToInbox(pairing, swap ? { t: 'swap', id, ts: Date.now(), basket: swap.basket, keys: swap.keys } : { t: 'basket', id, ts: Date.now(), basket }, { timeoutMs: 20000 }); }
  catch (e) {
    l.stop();
    if (e.code === 'offline') show('💤', 'Your computer didn\'t answer', 'Check it is switched on and awake, with <b>npm run home</b> running in the black window, then try again.');
    else show('⚠️', 'Could not send', esc(e.message) + '. Check your internet connection and try again.');
    return;
  }
  if (!heard) show(spin, 'Your computer has it. Starting…');
  setTimeout(() => {
    if (!heard && document.body.contains(box)) show('⏳', 'Your computer has the basket', 'Progress updates aren\'t coming through, but it should still be adding items. Check the browser window on your computer.');
  }, 45000);
  // stop listening when the sheet closes
  const obs = setInterval(() => { if (!document.body.contains(box)) { l.stop(); clearInterval(obs); } }, 2000);
}

// ---------- SETTINGS ----------
function viewSettings() {
  const s = S().settings;
  const cupList = [...s.cupboard].sort();
  const hidden = S().hidden.length;
  const body = `
    <div class="sec">Household</div>
    <div class="list"><div class="toggle"><span>People to cook for<small>New dinners start with this many portions</small></span>
      <div class="stepper"><button data-act="def-serv" data-d="-1" aria-label="Fewer">−</button>${s.servings}<button data-act="def-serv" data-d="1" aria-label="More">+</button></div></div>
      <label class="toggle"><span>Weekly budget<small>Shows how the basket compares</small></span><input class="input" id="budget" type="number" min="0" step="1" inputmode="decimal" style="width:110px" placeholder="£ none" value="${s.budget ?? ''}"></label></div>
    <div class="sec">Food we avoid</div>
    <div class="hint">Recipes containing these are hidden. Starter recipes are checked by ingredient; always check labels if it's an allergy.</div>
    <div class="chipset">${FLAGS.map(f => `<button class="chip ${s.exclude.includes(f) ? 'on' : ''}" data-act="flag" data-f="${f}">${FLAG_LABELS[f] || f}</button>`).join('')}</div>
    <div class="chipset"><button class="chip ghost" data-act="preset" data-p="veg">🌱 Vegetarian</button><button class="chip ghost" data-act="preset" data-p="vegan">🌿 Vegan</button><button class="chip ghost" data-act="preset" data-p="nofish">🐟 Just no fish</button><button class="chip ghost" data-act="preset" data-p="none">Eat everything</button></div>
    <div class="sec">What you cook with</div>
    <div class="hint">Recipes that need something you don't have are hidden. With an air fryer, oven recipes that suit it show air fryer timings too.</div>
    <div class="chipset">${APPLIANCES.map(([k, l]) => `<button class="chip ${s.appliances.includes(k) ? 'on' : ''}" data-act="appliance" data-k="${k}" aria-pressed="${s.appliances.includes(k)}">${l}</button>`).join('')}</div>
    <div class="sec">Store cupboard <small>${cupList.length} items</small></div>
    <div class="hint">Things you always have. They're left out of the basket (you can add them back any week).</div>
    <div class="chipset">${cupList.map(k => `<span class="chip">${esc(capitalise(k))}<button class="tag-x" data-act="cup-remove" data-key="${esc(k)}" aria-label="Remove ${esc(k)}">✕</button></span>`).join('')}</div>
    <form class="addline" id="cup-form"><input class="input" id="cup-add" list="cat-list2" placeholder="Add to cupboard" autocomplete="off"><button class="btn" type="submit">Add</button></form>
    <datalist id="cat-list2">${Object.keys(CATALOGUE).map(k => `<option value="${esc(capitalise(k))}">`).join('')}</datalist>
    <div class="btns"><button class="btn sm soft" data-act="cup-reset">Reset cupboard to defaults</button></div>
    <div class="sec">Choosing products on Ocado</div>
    <div class="hint">How the helper on your computer picks when Ocado has several. For one ingredient, tap ⋯ next to it in the basket.</div>
    <div class="chipset">${BRANDS.map(([v, l]) => `<button class="chip ${s.choosing.brand === v ? 'on' : ''}" data-act="brand" data-brand="${esc(v)}" aria-pressed="${s.choosing.brand === v}">${esc(l)}${v ? ' first' : ''}</button>`).join('')}</div>
    <div class="list">
      <label class="toggle"><span>Pick the best value<small>The cheapest way to get what your recipes need, without much left over. Off: Ocado's top result</small></span><input type="checkbox" class="switch" id="pick-value" ${s.choosing.value ? 'checked' : ''}></label>
      <label class="toggle"><span>Avoid organic<small>Only picks organic if there's nothing else</small></span><input type="checkbox" class="switch" id="pick-organic" ${s.choosing.noOrganic ? 'checked' : ''}></label>
      <label class="toggle"><span>Warn me if my brand costs more<small>Compared with a similar product and amount. Listed when the basket is done</small></span><select class="input" id="pick-warn" style="width:auto">${[...new Set([0, 10, 20, 30, 50, s.choosing.warnOver])].sort((a, b) => a - b).map(v => `<option value="${v}" ${s.choosing.warnOver === v ? 'selected' : ''}>${v ? `${v}% more` : 'Never'}</option>`).join('')}</select></label>
    </div>
    <div class="sec">Home computer</div>
    <div class="hint">Pair this phone with the Ocado helper on your computer, then send baskets to it from anywhere. Messages are end-to-end encrypted; your Ocado login stays on the computer. <a href="${HELP_URL}#send-from-your-phone-home-mode" target="_blank" rel="noopener">How to set it up</a></div>
    <div class="list">
      ${homePairing() ? `<div class="toggle"><span>✅ Paired<small id="home-status">Tap Check to see if your computer is on</small></span><button class="btn sm soft" data-act="home-check">Check</button></div>
      <div class="toggle"><span>Unpair this phone</span><button class="btn sm danger" data-act="home-unpair">Unpair</button></div>`
      : `<form class="toggle" id="pair-form"><span>Pairing code<small>Or just open the pairing link from your computer</small></span><input class="input" id="pair-code" style="width:150px" placeholder="FPP1…" autocomplete="off"></form>`}
    </div>
    <div class="sec">Ocado helper on this computer</div>
    <div class="hint">A small program on your computer that adds your basket to Ocado while you're logged in. It never sees your password. <a href="${HELP_URL}" target="_blank" rel="noopener">Setup guide</a></div>
    <div class="list">
      <label class="toggle"><span>Helper address<small>Only change this if you changed the helper's port</small></span><input class="input" id="helper" style="width:190px" value="${esc(s.helperUrl)}"></label>
      <div class="toggle"><span>Connection<small id="helper-status">Not checked</small></span><button class="btn sm soft" data-act="test-helper">Test</button></div>
    </div>
    <div class="sec">Importing recipes</div>
    <div class="list"><label class="toggle"><span>Use a public proxy if a site blocks the import<small>Only the recipe's web address is sent to it</small></span><input type="checkbox" class="switch" id="proxy" ${s.proxy ? 'checked' : ''}></label></div>
    <div class="sec">Backup</div>
    <div class="btns"><button class="btn alt" data-act="backup">⬇️ Download backup</button><label class="btn alt">⬆️ Restore<input type="file" id="restore" accept="application/json,.json" hidden></label></div>
    ${hidden ? `<div class="btns"><button class="btn soft" data-act="unhide">Show ${hidden} hidden starter ${hidden === 1 ? 'recipe' : 'recipes'} again</button></div>` : ''}
    <div class="btns"><button class="btn danger" data-act="reset">Reset everything</button></div>
    <div class="foot">Food planner · free & open source · <a href="https://github.com/roadtripes21-gif/Food-planner" target="_blank" rel="noopener">GitHub</a></div>`;
  // One block per heading, so a wide screen can lay them out side by side
  const [, ...parts] = body.split('<div class="sec">');
  return `
    <div class="top"><h1>Settings ⚙️</h1></div>
    <div class="sub">Everything is saved on this device only.</div>
    <div class="blocks">${parts.map(p => `<section class="block"><div class="sec">${p}</section>`).join('')}</div>`;
}
after.settings = () => {
  const b = document.getElementById('budget');
  b.addEventListener('change', () => { store.update(s => { const v = parseFloat(b.value); s.settings.budget = v > 0 ? Math.round(v * 100) / 100 : null; }); toast('Budget saved'); });
  const h = document.getElementById('helper');
  h.addEventListener('change', () => {
    const v = h.value.trim();
    if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(v)) { toast('Use an address like http://127.0.0.1:4747'); h.value = S().settings.helperUrl; return; }
    store.update(s => { s.settings.helperUrl = v.replace(/\/$/, ''); });
    toast('Saved');
  });
  document.getElementById('pair-form')?.addEventListener('submit', e => {
    e.preventDefault();
    const v = document.getElementById('pair-code').value.trim();
    try { parsePairingCode(v); store.update(st => { st.settings.homeCode = v; }); toast('Paired with your computer'); rerender(); }
    catch (err) { toast(err.message); }
  });
  document.getElementById('pick-value').addEventListener('change', e => store.update(s => { s.settings.choosing.value = e.target.checked; }));
  document.getElementById('pick-warn').addEventListener('change', e => store.update(s => { s.settings.choosing.warnOver = Number(e.target.value); }));
  document.getElementById('pick-organic').addEventListener('change', e => store.update(s => { s.settings.choosing.noOrganic = e.target.checked; }));
  document.getElementById('proxy').addEventListener('change', e => store.update(s => { s.settings.proxy = e.target.checked; }));
  document.getElementById('cup-form').addEventListener('submit', e => {
    e.preventDefault();
    const v = document.getElementById('cup-add').value.trim();
    if (!v) return;
    const key = matchIngredient(v, CATALOGUE) || v.toLowerCase();
    store.update(s => { if (!s.settings.cupboard.includes(key)) s.settings.cupboard.push(key); });
    toast(`${capitalise(key)} added to cupboard`);
    rerender();
  });
  document.getElementById('restore').addEventListener('change', async e => {
    const file = e.target.files[0];
    if (!file) return;
    try { store.importJSON(await file.text()); ui.facets = new Set(S().facets); toast('Backup restored'); rerender(); }
    catch (err) { toast(err.message || 'Could not read that file'); }
  });
};

// ---------- sheets ----------
function openSheet(html, onMount) {
  closeSheet();
  const el = document.createElement('div');
  el.className = 'scrim';
  el.id = 'sheet';
  el.innerHTML = `<div class="sheet" role="dialog" aria-modal="true"><div class="grab"></div>${html}</div>`;
  el.addEventListener('click', e => { if (e.target === el) closeSheet(); });
  document.body.appendChild(el);
  document.body.style.overflow = 'hidden';
  onMount?.(el);
}
function closeSheet() {
  const el = document.getElementById('sheet');
  if (!el) return;
  el.remove();
  document.body.style.overflow = '';
  if (rerender.pending) { rerender.pending = false; queueMicrotask(rerender); }
}

function pickerSheet(day) {
  const s = S();
  let q = '';
  let f = 'all';
  const pf = new Set(ui.facets);
  let pOpen = false;
  const render = () => {
    const base = allRecipes().filter(r => suits(r)).filter(r => {
      if (f === 'fav' && !isFav(r.id)) return false;
      if (f === 'quick' && r.time > 30) return false;
      if (f === 'veggie' && ['meat', 'fish', 'shellfish'].some(x => recipeFlags(r, CATALOGUE).has(x))) return false;
      if (f === 'mine' && !isCustom(r)) return false;
      if (q && !(r.title + ' ' + (r.tags || []).join(' ') + ' ' + r.ingredients.map(i => i.n).join(' ')).toLowerCase().includes(q)) return false;
      return true;
    });
    const list = base.filter(r => matchesFilters(r, pf, CATALOGUE));
    const fbox = document.getElementById('pick-filters');
    fbox.innerHTML = filterPanel(pf, pOpen, base);
    fbox.querySelector('details').addEventListener('toggle', e => { pOpen = e.target.open; });
    document.getElementById('pick-grid').innerHTML = `<div class="hint">${list.length} ${list.length === 1 ? 'recipe' : 'recipes'}</div>` + recipeGrid(list, 'choose');
    document.querySelectorAll('#pick-chips .chip').forEach(c => c.classList.toggle('on', c.dataset.f === f));
  };
  openSheet(`
    <h2>${DAY_NAMES[day]}'s dinner</h2><div class="sub">Pick a recipe</div>
    <label class="search"><span class="sr">Search</span><input class="input" id="pq" type="search" placeholder="Search" autocomplete="off"></label>
    <div class="chips" id="pick-chips">${[['all', 'All'], ['fav', '♥ Favourites'], ['quick', '⏱ Quick'], ['veggie', '🌱 Veggie'], ['mine', '✍️ Mine']].map(([k, l]) => `<button class="chip" data-f="${k}">${l}</button>`).join('')}</div>
    <div id="pick-filters"></div>
    <div id="pick-grid"></div>`, el => {
    el.querySelector('#pick-filters').addEventListener('click', e => {
      const b = e.target.closest('[data-facet],[data-facet-clear]');
      if (!b) return;
      if (b.dataset.facetClear) pf.clear(); else pf.has(b.dataset.facet) ? pf.delete(b.dataset.facet) : pf.add(b.dataset.facet);
      render();
    });
    el.querySelector('#pq').addEventListener('input', e => { q = e.target.value.trim().toLowerCase(); render(); });
    el.querySelector('#pick-chips').addEventListener('click', e => { const c = e.target.closest('.chip'); if (c) { f = c.dataset.f; render(); } });
    el.querySelector('#pick-grid').addEventListener('click', e => {
      const c = e.target.closest('[data-act="choose"]');
      if (!c) return;
      setDay(day, c.dataset.id);
      closeSheet();
      toast(`${DAY_NAMES[day]}: ${recipeById(c.dataset.id).title}`);
      rerender();
    });
    render();
  });
}

function dayMenu(day) {
  const w = store.week(ui.week);
  const d = w.days[day];
  const r = d && recipeById(d.id);
  if (!r) return pickerSheet(day);
  openSheet(`
    <h2>${esc(r.title)}</h2><div class="sub">${DAY_NAMES[day]} · ${esc(r.time)} min</div>
    <div class="menu">
      <div class="toggle"><span>Portions</span><div class="stepper"><button data-sact="dserv" data-d="-1" aria-label="Fewer">−</button><span id="dserv">${d.servings}</span><button data-sact="dserv" data-d="1" aria-label="More">+</button></div></div>
    </div>
    <div class="menu">
      <a href="#/recipe/${encodeURIComponent(r.id)}"><span class="e">📖</span><span>View recipe</span></a>
      <button data-sact="lock"><span class="e">${d.locked ? '🔓' : '🔒'}</span><span>${d.locked ? 'Unlock' : 'Lock'} this dinner<small>${d.locked ? 'Let Reshuffle replace it' : 'Reshuffle will keep it'}</small></span></button>
      <button data-sact="swap"><span class="e">🔄</span><span>Swap for another recipe</span></button>
      <button data-sact="move"><span class="e">📅</span><span>Move to another day</span></button>
      <button data-sact="remove" class="danger"><span class="e">🗑️</span><span>Remove from ${DAY_NAMES[day]}</span></button>
    </div>
    <div id="movepick"></div>`, el => {
    el.addEventListener('click', e => {
      const b = e.target.closest('[data-sact]');
      if (!b) return;
      const a = b.dataset.sact;
      if (a === 'dserv') {
        d.servings = Math.max(1, Math.min(12, d.servings + +b.dataset.d));
        el.querySelector('#dserv').textContent = d.servings;
        store.save();
        rerender.pending = true;
      } else if (a === 'swap') pickerSheet(day);
      else if (a === 'remove') { setDay(day, null); closeSheet(); rerender(); toast('Removed'); }
      else if (a === 'lock') { closeSheet(); toggleLock(day); }
      else if (a === 'move') {
        el.querySelector('#movepick').innerHTML = `<div class="sub">Move to…</div>${dayPickHtml('moveto')}`;
      } else if (a === 'moveto') {
        const to = +b.dataset.day;
        const tmp = w.days[to];
        w.days[to] = w.days[day];
        w.days[day] = tmp;
        store.save();
        closeSheet();
        rerender();
        toast(tmp ? 'Swapped days' : `Moved to ${DAY_NAMES[to]}`);
      }
    });
  });
}
function dayPickHtml(act) {
  const w = store.week(ui.week);
  return `<div class="daypick">${DAYS.map((dn, i) => {
    const r = w.days[i] && recipeById(w.days[i].id);
    return `<button class="${r ? 'filled' : ''}" data-sact="${act}" data-day="${i}">${dn}<small>${dateFor(ui.week, i).getDate()}</small><small>${r ? esc(r.emoji || '🍽️') : '＋'}</small></button>`;
  }).join('')}</div>`;
}

function addToWeekSheet(id) {
  const r = recipeById(id);
  openSheet(`<h2>Add to ${weekLabel(ui.week).toLowerCase()}</h2><div class="sub">${esc(r.title)} · tap a day (filled days get replaced)</div>${dayPickHtml('addday')}
    <div class="btns"><button class="btn alt block" data-sact="nextweek">Show next week instead</button></div>`, el => {
    el.addEventListener('click', e => {
      const b = e.target.closest('[data-sact]');
      if (!b) return;
      if (b.dataset.sact === 'nextweek') { ui.week = store.addDays(ui.week, 7); addToWeekSheet(id); return; }
      const day = +b.dataset.day;
      setDay(day, id, detail.id === id ? detail.servings : undefined);
      closeSheet();
      toast(`Added to ${DAY_NAMES[day]}`);
      rerender();
    });
  });
}

function ownChoiceText(key) {
  const own = choosing().items[key];
  if (!own) return `Your usual: ${choosingSummary()}`;
  return [own.brand === undefined ? '' : own.brand || 'Any brand', own.noOrganic === false ? 'organic is fine' : ''].filter(Boolean).join(', ');
}

// Your own choice for one ingredient, remembered every week.
function chooseSheet(i) {
  const own = { ...choosing().items[i.key] };
  const custom = own.brand && !BRANDS.some(b => b[0] === own.brand) ? own.brand : '';
  const chip = (on, v, l) => `<button type="button" class="chip ${on ? 'on' : ''}" data-brand="${esc(v)}" aria-pressed="${on}">${esc(l)}</button>`;
  openSheet(`
    <h2>Which ${esc(i.name.toLowerCase())}?</h2><div class="sub">Used every week, until you change it</div>
    <form id="choose-form">
      <div class="chipset" id="choose-brand">${chip(own.brand === undefined, 'usual', 'My usual')}${BRANDS.map(([v, l]) => chip(own.brand === v, v, l)).join('')}</div>
      <label class="field"><span>Or type a brand or product</span><input class="input" id="choose-text" maxlength="60" autocomplete="off" placeholder="e.g. Oakham Gold, Heinz" value="${esc(custom)}"></label>
      <div class="list"><label class="toggle"><span>Organic is fine for this<small>Even if you avoid it elsewhere</small></span><input type="checkbox" class="switch" id="choose-organic" ${own.noOrganic === false ? 'checked' : ''}></label></div>
      <div class="hint">If Ocado doesn't have it, the helper picks the next best and tells you.</div>
      <div class="btns"><button class="btn block" type="submit">Save</button></div>
    </form>`, el => {
    const text = el.querySelector('#choose-text');
    const mark = v => el.querySelectorAll('#choose-brand .chip').forEach(c => { const on = c.dataset.brand === v; c.classList.toggle('on', on); c.setAttribute('aria-pressed', on); });
    el.querySelector('#choose-brand').addEventListener('click', e => {
      const c = e.target.closest('[data-brand]');
      if (!c) return;
      if (c.dataset.brand === 'usual') delete own.brand; else own.brand = c.dataset.brand;
      text.value = '';
      mark(c.dataset.brand);
    });
    text.addEventListener('input', () => {
      const v = text.value.trim();
      if (v) { own.brand = v; mark(null); } else { delete own.brand; mark('usual'); }
    });
    el.querySelector('#choose-form').addEventListener('submit', e => {
      e.preventDefault();
      if (el.querySelector('#choose-organic').checked) own.noOrganic = false; else delete own.noOrganic;
      store.update(s => { if (Object.keys(own).length) s.settings.choosing.items[i.key] = own; else delete s.settings.choosing.items[i.key]; });
      closeSheet();
      toast(`Saved for ${i.name.toLowerCase()}`);
      rerender();
    });
  });
}

function itemMenu(key) {
  const list = currentList();
  const i = list.items.find(x => x.key === key);
  if (!i) return;
  const w = store.week(ui.week);
  const extraIdx = w.extras.findIndex(x => (matchIngredient(x.name, CATALOGUE) || 'extra:' + x.name.toLowerCase()) === key || 'extra:' + x.name.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').replace(/\s+/g, ' ').trim() === key);
  openSheet(`
    <h2>${esc(i.name)}</h2><div class="sub">${esc([i.display, i.packLabel, i.price != null ? '≈ ' + money(i.price) : ''].filter(Boolean).join(' · '))}</div>
    ${i.recipes.length ? `<div class="hint">For: ${esc(i.recipes.join(', '))}</div>` : ''}
    <div class="menu">
      <button data-sact="have"><span class="e">✅</span><span>I already have this<small>Skip it this week only</small></span></button>
      <button data-sact="cupboard"><span class="e">🏠</span><span>Always in my cupboard<small>Skip it every week</small></span></button>
      <button data-sact="choose"><span class="e">🎯</span><span>Choose which one to buy<small>${esc(ownChoiceText(key))}</small></span></button>
      <a href="${esc(ocadoSearchUrl(searchTerm(i)))}" target="_blank" rel="noopener"><span class="e">🔎</span><span>Search on Ocado</span></a>
      ${extraIdx >= 0 ? `<button data-sact="rm-extra" class="danger"><span class="e">🗑️</span><span>Remove extra item</span></button>` : ''}
    </div>`, el => {
    el.addEventListener('click', e => {
      const b = e.target.closest('[data-sact]');
      if (!b) return;
      const a = b.dataset.sact;
      if (a === 'choose') { chooseSheet(i); return; }
      if (a === 'have') { if (!w.have.includes(key)) w.have.push(key); toast('Skipped this week'); }
      if (a === 'cupboard') { store.update(s => { if (!s.settings.cupboard.includes(key)) s.settings.cupboard.push(key); }); toast('Added to your cupboard'); }
      if (a === 'rm-extra') { w.extras.splice(extraIdx, 1); toast('Removed'); }
      store.save();
      closeSheet();
      rerender();
    });
  });
}

async function sendSheet() {
  const all = currentList();
  const list = stillToBuy(all, store.week(ui.week).got); // ticked items stay behind, however it's sent
  const ticked = all.items.length - list.items.length;
  const basket = basketFromList(list, ui.week, choosing());
  const helperUrl = S().settings.helperUrl;
  openSheet(`
    <h2>Send it to Ocado 🛒</h2>
    <div class="sub">${basket.items.length} ${basket.items.length === 1 ? 'item' : 'items'} · ≈ ${money(list.total)}${ticked ? ` · ${ticked} ticked, left out` : ''}. The helper on your computer adds them to your trolley; you check out yourself.</div>
    <div class="hint">🎯 Picking: ${esc(choosingSummary())} · <a href="#/settings">change</a></div>
    <div class="menu">
      ${homePairing() ? `<button data-sact="home"><span class="e">🏠</span><span>Send to my computer at home<small>The helper there fills your whole trolley. Works from anywhere</small></span></button>` : ''}
      <button data-sact="phone"><span class="e">📱</span><span>Add on this phone, item by item<small>Opens each item on Ocado for you to add. No computer needed</small></span></button>
    </div>
    <div class="sub" style="padding-top:4px">${homePairing() ? 'Or, on the computer itself:' : 'Or fill the whole trolley from your computer (<a href="#/settings">pair it</a> to send from anywhere):'}</div>
    <div class="menu">
      <button data-sact="direct" id="direct-btn"><span class="e">⚡</span><span>Send to the helper on this computer<small id="helper-line">Checking for the helper…</small></span></button>
      <button data-sact="code"><span class="e">📋</span><span>Copy basket code<small>Paste it into the helper on your computer</small></span></button>
      ${navigator.share ? `<button data-sact="share"><span class="e">📤</span><span>Share basket code<small>Send it to your computer (AirDrop, email, notes…)</small></span></button>` : ''}
      <button data-sact="file"><span class="e">⬇️</span><span>Download basket file<small>basket.json for the helper</small></span></button>
      <button data-sact="text"><span class="e">📝</span><span>Copy as a shopping list<small>Plain text for notes or messages</small></span></button>
      <a href="${HELP_URL}" target="_blank" rel="noopener"><span class="e">❓</span><span>How to set up the helper</span></a>
    </div>
    <div id="code-box"></div>`, async el => {
    let code = null;
    const getCode = async () => (code ||= await encodeBasket(basket));
    pingHelper(helperUrl).then(ok => {
      const line = el.querySelector('#helper-line');
      if (line) line.textContent = ok ? 'Helper found – one tap to fill your trolley' : 'Not running here. Start it with "npm run serve" on your computer.';
      el.querySelector('#direct-btn').dataset.ok = ok ? '1' : '';
    });
    el.addEventListener('click', async e => {
      const b = e.target.closest('[data-sact]');
      if (!b) return;
      const a = b.dataset.sact;
      try {
        if (a === 'phone') { closeSheet(); go('#/shop'); return; }
        if (a === 'home') { await sendHome(el, basket); return; }
        if (a === 'direct') {
          if (!b.dataset.ok && !(await pingHelper(helperUrl))) { toast('Helper not found on this computer'); return; }
          const r = await sendToHelper(helperUrl, basket);
          toast(`Sent ${r.count ?? basket.items.length} items. Watch the Ocado window; a summary shows there at the end`);
          closeSheet();
        } else if (a === 'code') {
          const c = await getCode();
          el.querySelector('#code-box').innerHTML = `<div class="code">${esc(c)}</div><div class="hint">On your computer: <code>npm start</code> in the ocado-helper folder, then paste this code.</div>`;
          await copy(c);
          toast('Basket code copied');
        } else if (a === 'share') {
          const c = await getCode();
          await navigator.share({ title: 'Ocado basket code', text: c }).catch(() => {});
        } else if (a === 'file') {
          download('basket.json', JSON.stringify(basket, null, 2), 'application/json');
        } else if (a === 'text') {
          await copy(listAsText(list, `Shopping list – ${weekLabel(ui.week).toLowerCase()}`));
          toast('Shopping list copied');
        }
      } catch (err) { toast(err.message || 'Something went wrong'); }
    });
  });
}

function importSheet() {
  const s = S().settings;
  openSheet(`
    <h2>Import a recipe 🔗</h2>
    <div class="sub">Paste a link from BBC Good Food, Mob, Jamie Oliver and most recipe sites.</div>
    <form id="imp-url" class="addline" style="margin-top:0"><input class="input" id="imp-link" type="url" inputmode="url" placeholder="https://…" required><button class="btn" type="submit" id="imp-go">Import</button></form>
    <div class="hint" id="imp-msg" style="padding-top:8px"></div>
    <div class="sec">Or paste the recipe text</div>
    <label class="field"><span class="sr">Recipe text</span><textarea class="input" id="imp-text" placeholder="Title&#10;Ingredients&#10;500g beef mince&#10;…&#10;Method&#10;Brown the mince…"></textarea></label>
    <div class="btns"><button class="btn alt block" data-sact="text">Use this text</button></div>`, el => {
    el.querySelector('#imp-url').addEventListener('submit', async e => {
      e.preventDefault();
      const url = el.querySelector('#imp-link').value.trim();
      const btn = el.querySelector('#imp-go');
      const msg = el.querySelector('#imp-msg');
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner"></span>';
      msg.textContent = 'Fetching the recipe…';
      try {
        const helperUp = await pingHelper(s.helperUrl);
        const r = await importFromUrl(url, { helperUrl: helperUp ? s.helperUrl : null, useProxy: s.proxy });
        startDraft(r);
      } catch (err) {
        msg.innerHTML = `${esc(err.message)} ${s.proxy ? '' : 'Turning on the proxy in Settings may help. '}You can also paste the recipe text below.`;
        btn.disabled = false;
        btn.textContent = 'Import';
      }
    });
    el.addEventListener('click', e => {
      if (e.target.closest('[data-sact="text"]')) {
        const t = el.querySelector('#imp-text').value.trim();
        if (!t) { toast('Paste some recipe text first'); return; }
        startDraft(recipeFromText(t));
      }
    });
  });
}
function startDraft(r) {
  draft = { ...blankDraft(), ...r, id: null, emoji: r.emoji || guessEmoji(r.title), colors: randomColors() };
  closeSheet();
  go('#/edit/draft');
}
function guessEmoji(t) {
  const s = (t || '').toLowerCase();
  const map = [['pizza', '🍕'], ['burger', '🍔'], ['taco', '🌮'], ['burrito', '🌯'], ['curry', '🍛'], ['pasta', '🍝'], ['spaghetti', '🍝'], ['noodle', '🍜'], ['ramen', '🍜'], ['soup', '🍲'], ['stew', '🍲'], ['chicken', '🍗'], ['salad', '🥗'], ['rice', '🍚'], ['steak', '🥩'], ['beef', '🥩'], ['lamb', '🍖'], ['pie', '🥧'], ['egg', '🍳'], ['salmon', '🐟'], ['fish', '🐟'], ['prawn', '🍤'], ['sausage', '🌭'], ['mushroom', '🍄'], ['veg', '🥦']];
  return (map.find(([k]) => s.includes(k)) || [0, '🍽️'])[1];
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    document.execCommand('copy'); ta.remove();
  }
}
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ---------- events ----------
document.addEventListener('click', e => {
  const b = e.target.closest('[data-facet],[data-facet-clear]');
  if (!b || !$app.contains(b)) return; // the day picker handles its own
  if (b.dataset.facetClear) ui.facets.clear();
  else ui.facets.has(b.dataset.facet) ? ui.facets.delete(b.dataset.facet) : ui.facets.add(b.dataset.facet);
  store.update(s => { s.facets = [...ui.facets]; });
  rerender();
});

document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]');
  if (!el || el.closest('#sheet')) return;
  const a = el.dataset.act;
  const s = S();
  switch (a) {
    case 'dismiss-welcome': store.update(st => { st.seenWelcome = true; }); rerender(); break;
    case 'week-prev': ui.week = store.addDays(ui.week, -7); rerender(); break;
    case 'week-next': ui.week = store.addDays(ui.week, 7); rerender(); break;
    case 'week-now': e.preventDefault(); ui.week = store.planningWeekKey(); rerender(); break;
    case 'autofill': autofill(); break;
    case 'nights': store.update(st => { st.settings.nights = Math.max(1, Math.min(7, st.settings.nights + +el.dataset.d)); }); rerender(); break;
    case 'lock': toggleLock(+el.dataset.day); break;
    case 'pair-yes':
      store.update(st => { st.settings.homeCode = el.dataset.code; });
      history.replaceState(null, '', '#/settings');
      toast('Paired with your computer 🏠'); route(); break;
    case 'home-unpair':
      if (confirm('Unpair this phone from your computer?')) { store.update(st => { delete st.settings.homeCode; }); rerender(); }
      break;
    case 'home-check': {
      const line = document.getElementById('home-status');
      line.textContent = 'Asking your computer…';
      try {
        const ok = await pingHome(homePairing());
        line.textContent = ok ? '✅ Your computer is on and ready' : 'No answer. Is it on and awake, with "npm run home" running?';
      } catch (err) { line.textContent = 'Could not reach the relay: ' + err.message; }
      break;
    }
    case 'clear-week':
      if (confirm('Clear all dinners this week?')) { store.week(ui.week).days = Array(7).fill(null); store.save(); rerender(); }
      break;
    case 'pick-day': pickerSheet(+el.dataset.day); break;
    case 'day-menu': dayMenu(+el.dataset.day); break;
    case 'filter': ui.filter = el.dataset.f; rerender(); break;
    case 'open-recipe': go(`#/recipe/${encodeURIComponent(el.dataset.id)}`); break;
    case 'back': if (history.length > 1) history.back(); else go('#/recipes'); break;
    case 'fav': {
      const id = el.dataset.id;
      store.update(st => { st.favourites = st.favourites.includes(id) ? st.favourites.filter(x => x !== id) : [...st.favourites, id]; });
      toast(isFav(id) ? 'Added to favourites ♥' : 'Removed from favourites');
      rerender(); break;
    }
    case 'serv': detail.servings = Math.max(1, Math.min(12, detail.servings + +el.dataset.d)); rerender(); break;
    case 'step-done': { const n = +el.dataset.n; detail.done.has(n) ? detail.done.delete(n) : detail.done.add(n); rerender(); break; }
    case 'meal-start': {
      const r = recipeById(el.dataset.id);
      unlockSound();
      timers.add({ recipe: r.id, step: 'meal', label: 'Whole meal', title: r.title, total: +el.dataset.min * 60000 });
      refreshTimers(); break;
    }
    case 'timer-start': unlockSound(); timers.add(timerFor(el.dataset)); refreshTimers(); break;
    case 'timer-later': unlockSound(); laterSheet(timerFor(el.dataset)); break;
    case 'cook-with': store.update(st => { st.settings.cookWith = el.dataset.with; }); rerender(); break;
    case 'appliance': {
      const k = el.dataset.k;
      store.update(st => { const have = st.settings.appliances; st.settings.appliances = have.includes(k) ? have.filter(x => x !== k) : [...have, k]; });
      rerender(); break;
    }
    case 'add-to-week': addToWeekSheet(el.dataset.id); break;
    case 'copy-recipe': {
      const r = recipeById(el.dataset.id);
      draft = { ...JSON.parse(JSON.stringify(r)), id: null, title: r.title + ' (my version)' };
      go('#/edit/draft'); break;
    }
    case 'delete-recipe':
      if (confirm('Delete this recipe? It will also be removed from any planned weeks.')) {
        const id = el.dataset.id;
        store.update(st => {
          st.custom = st.custom.filter(c => c.id !== id);
          st.favourites = st.favourites.filter(f => f !== id);
          for (const w of Object.values(st.weeks)) w.days = w.days.map(d => (d && d.id === id ? null : d));
        });
        toast('Recipe deleted'); go('#/recipes');
      }
      break;
    case 'hide-recipe':
      store.update(st => { st.hidden.push(el.dataset.id); });
      toast('Hidden. You can bring it back in Settings.'); go('#/recipes'); break;
    case 'import': importSheet(); break;
    case 'got': {
      const w = store.week(ui.week);
      const k = el.dataset.key;
      w.got = w.got.includes(k) ? w.got.filter(x => x !== k) : [...w.got, k];
      store.save(); rerender(); break;
    }
    case 'item-menu': itemMenu(el.dataset.key); break;
    case 'shop-added': {
      const w = store.week(ui.week);
      if (!w.got.includes(el.dataset.key)) w.got.push(el.dataset.key);
      store.save(); rerender(); break;
    }
    case 'shop-skip': {
      const w = store.week(ui.week);
      if (!w.have.includes(el.dataset.key)) w.have.push(el.dataset.key);
      store.save(); toast('Skipped – you have it'); rerender(); break;
    }
    case 'shop-copy': await copy(el.dataset.text); toast('Copied'); break;
    case 'shop-reset': store.week(ui.week).got = []; store.save(); rerender(); break;
    case 'toggle-skipped': ui.showSkipped = !ui.showSkipped; rerender(); break;
    case 'unskip': {
      const k = el.dataset.key;
      if (el.dataset.reason === 'have') { const w = store.week(ui.week); w.have = w.have.filter(x => x !== k); store.save(); }
      else store.update(st => { st.settings.cupboard = st.settings.cupboard.filter(x => x !== k); });
      toast('Added back to the basket'); rerender(); break;
    }
    case 'send': sendSheet(); break;
    case 'def-serv': store.update(st => { st.settings.servings = Math.max(1, Math.min(12, st.settings.servings + +el.dataset.d)); }); rerender(); break;
    case 'flag': {
      const f = el.dataset.f;
      store.update(st => { st.settings.exclude = st.settings.exclude.includes(f) ? st.settings.exclude.filter(x => x !== f) : [...st.settings.exclude, f]; });
      rerender(); break;
    }
    case 'brand': store.update(st => { st.settings.choosing.brand = el.dataset.brand; }); rerender(); break;
    case 'preset': {
      const p = { veg: ['meat', 'poultry', 'pork', 'red-meat', 'fish', 'shellfish'], vegan: ['meat', 'poultry', 'pork', 'red-meat', 'fish', 'shellfish', 'dairy', 'egg'], nofish: ['fish', 'shellfish'], none: [] }[el.dataset.p];
      store.update(st => { st.settings.exclude = p; });
      rerender(); break;
    }
    case 'cup-remove': store.update(st => { st.settings.cupboard = st.settings.cupboard.filter(k => k !== el.dataset.key); }); rerender(); break;
    case 'cup-reset': store.update(st => { st.settings.cupboard = defaultCupboard(CATALOGUE); }); toast('Cupboard reset'); rerender(); break;
    case 'test-helper': {
      const line = document.getElementById('helper-status');
      line.textContent = 'Checking…';
      const ok = await pingHelper(s.settings.helperUrl);
      line.textContent = ok ? '✅ Helper is running on this computer' : 'Not found. Run "npm run serve" in the ocado-helper folder on this computer.';
      break;
    }
    case 'backup': download(`food-planner-backup-${store.ymd(new Date())}.json`, store.exportJSON(), 'application/json'); break;
    case 'unhide': store.update(st => { st.hidden = []; }); toast('Starter recipes are back'); rerender(); break;
    case 'reset':
      if (confirm('Reset everything? This deletes your recipes, plans and settings on this device.')) { store.reset(); ui.facets.clear(); ui.week = store.planningWeekKey(); toast('Reset done'); go('#/week'); }
      break;
  }
});

document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });

window.addEventListener('hashchange', route);
route();
// When a timer starts, stops or goes off, update its button if that recipe is open.
startDock(() => { if (location.hash.startsWith('#/recipe/') && !document.getElementById('sheet')) rerender(); });

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
