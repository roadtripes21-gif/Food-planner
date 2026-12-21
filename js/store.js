// All app state lives in localStorage on this one device.
import { CATALOGUE } from './data/catalogue.js';
import { defaultCupboard } from './ingredients.js';

const KEY = 'food-planner:v1';

// The week to plan by default: from Saturday on, that's next week.
export function planningWeekKey(date = new Date()) {
  const dow = date.getDay();
  return weekKey(dow === 6 || dow === 0 ? new Date(date.getFullYear(), date.getMonth(), date.getDate() + 2) : date);
}

export function weekKey(date = new Date()) {
  // Monday of the week, as YYYY-MM-DD (local time)
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - day);
  return ymd(d);
}
export function ymd(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function addDays(key, n) {
  const [y, m, d] = key.split('-').map(Number);
  const dt = new Date(y, m - 1, d + n);
  return ymd(dt);
}

function defaults() {
  return {
    version: 1,
    settings: {
      servings: 2,
      exclude: ['fish', 'shellfish'],
      cupboard: defaultCupboard(CATALOGUE),
      budget: null,
      proxy: true,
      helperUrl: 'http://127.0.0.1:4747',
      nights: 7,
      appliances: ['oven', 'hob', 'blender'],
      cookWith: 'oven',    // or 'airfryer': which timings a recipe opens with
      // How the helper picks products on Ocado. `items` holds your own choices, by ingredient.
      choosing: { brand: '', value: true, noOrganic: true, warnOver: 20, items: {} },
    },
    custom: [],          // user + imported recipes
    hidden: [],          // starter recipe ids hidden from the library
    favourites: [],
    facets: [],          // recipe filters, shared by Recipes and Fill the week
    recent: [],          // recipe ids recently picked by Fill the week, newest last
    weeks: {},           // weekKey -> { days: [ {id, servings} | null ] x7, extras: [{name, packs}], have: [keys], got: [keys] }
    seenWelcome: false,
  };
}

let state = load();

// Saved data from an older version may lack newer settings.
function withDefaults(s) {
  const d = defaults();
  const settings = { ...d.settings, ...(s.settings || {}) };
  settings.choosing = { ...d.settings.choosing, ...settings.choosing };
  return { ...d, ...s, settings };
}

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaults();
    const s = JSON.parse(raw);
    return withDefaults(s);
  } catch {
    return defaults();
  }
}

export function get() { return state; }

export function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); }
  catch (e) { console.warn('Could not save', e); }
}

export function update(fn) { fn(state); save(); }

export function week(key) {
  if (!state.weeks[key]) state.weeks[key] = { days: Array(7).fill(null), extras: [], have: [], got: [] };
  const w = state.weeks[key];
  w.extras ||= []; w.have ||= []; w.got ||= [];
  return w;
}

export function exportJSON() { return JSON.stringify(state, null, 2); }

export function importJSON(text) {
  const s = JSON.parse(text);
  if (!s || s.version !== 1 || typeof s.settings !== 'object') throw new Error('This is not a Food planner backup.');
  state = withDefaults(s);
  save();
}

export function reset() { state = defaults(); save(); }
