// Import a recipe from a web page (schema.org JSON-LD) or pasted text.
import { parseLine, matchIngredient } from './ingredients.js';
import { CATALOGUE } from './data/catalogue.js';

// Public CORS proxies, used only when the site blocks the browser and the helper is not running.
// Only the recipe URL is sent to them.
const PROXIES = [
  u => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}`,
  u => `https://corsproxy.io/?url=${encodeURIComponent(u)}`,
];

async function fetchText(url, ms = 12000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.text();
  } finally { clearTimeout(t); }
}

export async function fetchPage(url, { helperUrl, useProxy }) {
  const errors = [];
  try { return await fetchText(url); } catch (e) { errors.push('direct: ' + e.message); }
  if (helperUrl) {
    try { return await fetchText(helperUrl.replace(/\/$/, '') + '/fetch?url=' + encodeURIComponent(url), 15000); }
    catch (e) { errors.push('helper: ' + e.message); }
  }
  if (useProxy) {
    for (const p of PROXIES) {
      try { return await fetchText(p(url)); } catch (e) { errors.push('proxy: ' + e.message); }
    }
  }
  const err = new Error('Could not load that page.');
  err.details = errors;
  throw err;
}

export async function importFromUrl(url, opts) {
  if (!/^https?:\/\//i.test(url)) throw new Error('Please paste a full web address starting with https://');
  const html = await fetchPage(url, opts);
  const recipe = recipeFromHtml(html, url);
  if (!recipe) throw new Error('No recipe found on that page. Try "Paste text" instead.');
  return recipe;
}

export function findRecipeNode(data) {
  if (!data) return null;
  if (Array.isArray(data)) { for (const d of data) { const r = findRecipeNode(d); if (r) return r; } return null; }
  if (typeof data !== 'object') return null;
  const type = data['@type'];
  if (type === 'Recipe' || (Array.isArray(type) && type.includes('Recipe'))) return data;
  if (data['@graph']) return findRecipeNode(data['@graph']);
  if (data.mainEntity) return findRecipeNode(data.mainEntity);
  return null;
}

export function recipeFromHtml(html, url = '') {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
    let data;
    try { data = JSON.parse(s.textContent.trim()); } catch { continue; }
    const node = findRecipeNode(data);
    if (node) return recipeFromJsonLd(node, url);
  }
  return null;
}

const decode = s => {
  const t = document.createElement('textarea');
  t.innerHTML = String(s ?? '');
  return t.value.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
};

export function isoMinutes(d) {
  if (!d || typeof d !== 'string') return null;
  const m = d.match(/P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?/i);
  if (!m) return null;
  const mins = (+m[1] || 0) * 1440 + (+m[2] || 0) * 60 + (+m[3] || 0);
  return mins || null;
}

function flattenSteps(ins) {
  if (!ins) return [];
  if (typeof ins === 'string') return ins.split(/\n+|(?<=\.)\s+(?=[A-Z])/).map(decode).filter(Boolean);
  if (Array.isArray(ins)) return ins.flatMap(flattenSteps);
  if (typeof ins === 'object') {
    if (ins.itemListElement) return flattenSteps(ins.itemListElement);
    if (ins.text) return [decode(ins.text)];
    if (ins.name) return [decode(ins.name)];
  }
  return [];
}

function servingsFrom(y) {
  const v = Array.isArray(y) ? y[0] : y;
  const n = parseInt(String(v ?? ''), 10);
  return n > 0 && n < 50 ? n : 4;
}

function imageFrom(img) {
  if (!img) return '';
  if (typeof img === 'string') return img;
  if (Array.isArray(img)) return imageFrom(img[0]);
  return img.url || '';
}

export function toIngredients(lines) {
  return lines.map(decode).filter(Boolean).map(line => {
    const p = parseLine(line);
    const key = matchIngredient(p.n, CATALOGUE);
    return { q: p.q, u: p.u, n: p.n || line, prep: p.prep, key: key || undefined, raw: line };
  });
}

export function recipeFromJsonLd(node, url) {
  const title = decode(node.name) || 'Imported recipe';
  const kcal = parseInt(String(node.nutrition?.calories ?? ''), 10) || null;
  return {
    title,
    description: decode(node.description).slice(0, 240),
    image: imageFrom(node.image),
    time: isoMinutes(node.totalTime) || ((isoMinutes(node.prepTime) || 0) + (isoMinutes(node.cookTime) || 0)) || 30,
    serves: servingsFrom(node.recipeYield),
    kcal,
    ingredients: toIngredients([].concat(node.recipeIngredient || node.ingredients || [])),
    steps: flattenSteps(node.recipeInstructions),
    source: url,
    tags: [],
  };
}

// Pasted text: look for "Ingredients" and "Method/Instructions" headings.
export function recipeFromText(text) {
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  let title = lines[0] || 'My recipe';
  let mode = null;
  const ing = [], steps = [];
  let serves = 2;
  for (const l of lines.slice(1)) {
    const low = l.toLowerCase().replace(/[:\s]+$/, '');
    if (/^(ingredients?|you will need|shopping list)$/.test(low)) { mode = 'i'; continue; }
    if (/^(method|instructions?|directions?|steps?|how to make it|preparation)$/.test(low)) { mode = 's'; continue; }
    const sm = low.match(/^(serves|servings|makes)\s*:?\s*(\d+)/);
    if (sm) { serves = +sm[2]; continue; }
    if (mode === 'i') ing.push(l);
    else if (mode === 's') steps.push(l.replace(/^(step\s*)?\d+[.):]?\s*/i, ''));
  }
  if (!mode) {
    // no headings: lines that start with a number look like ingredients
    for (const l of lines.slice(1)) (/^[\d½¼¾⅓]/.test(l) && l.length < 80 ? ing : steps).push(l);
  }
  return { title, description: '', image: '', time: 30, serves, kcal: null, ingredients: toIngredients(ing), steps, source: '', tags: [] };
}
