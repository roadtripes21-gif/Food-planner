// Works through a basket one item at a time, stopping whenever you or Ocado need it to.
import { addViaPinned, addViaSearch, swapProduct, ensureLoggedIn, openPrompt, LoggedOut, NeedsYou } from './ocado.mjs';

const ITEM_TIMEOUT_MS = 90000;
const MAX_PROMPTS_PER_ITEM = 5;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function withTimeout(p, ms, label) {
  let t;
  return Promise.race([p, new Promise((_, rej) => { t = setTimeout(() => rej(new Error('Timed out: ' + label)), ms); })]).finally(() => clearTimeout(t));
}

/**
 * Opens Ocado, makes sure you are logged in, and returns { run, rest, page }.
 * run(name, fn) does one job on the page, and does it again after any pause, pop-up or login.
 */
async function startSession(context, { control, baseUrl, slow, gapMs = [400, 900], onLogin, onPause, log }) {
  const login = p => ensureLoggedIn(p, { baseUrl, onLogin, log });
  // The page to work in. You may have closed tabs while we were stopped.
  const usablePage = page => {
    if (!page.isClosed()) return page;
    const open = context.pages();
    if (!open.length) throw new Error('The Ocado window was closed');
    return open[open.length - 1];
  };
  let page = await login(context.pages()[0] || await context.newPage());

  const run = async (name, fn) => {
    let sofar;
    for (let prompts = 0; ; prompts++) {
      await control.gate({ onPause });
      page = usablePage(page);
      try { return await withTimeout(fn(page, sofar), ITEM_TIMEOUT_MS, name); }
      catch (e) {
        if (!(e instanceof NeedsYou || e instanceof LoggedOut)) throw e;
        if (prompts >= MAX_PROMPTS_PER_ITEM) throw new Error(`Ocado kept asking: ${e.message}`);
        if (e instanceof LoggedOut) { page = await login(page); continue; }
        sofar = e.sofar || sofar;
        control.pause(e.message);
      }
    }
  };
  // A short breather between items. Something may have popped up: don't move the page on underneath it.
  const rest = async () => {
    await sleep((gapMs[0] + Math.random() * (gapMs[1] - gapMs[0])) * (slow ? 3 : 1));
    const prompt = page.isClosed() ? null : await openPrompt(page);
    if (prompt) control.pause(prompt);
  };
  return { run, rest };
}

export async function fillTrolley(context, basket, { control, searchUrl, products = {}, slow = false, onProgress, onPause, log = console.log, ...opts }) {
  const { run, rest } = await startSession(context, { control, slow, onPause, log, ...opts });
  const result = { added: [], notFound: [], failed: [] };
  const total = basket.items.length;
  const ours = new Set(); // products added in this run
  const addItem = item => {
    const pinned = products[item.search.toLowerCase()] || products[item.name.toLowerCase()];
    return run(item.name, (page, sofar) => (pinned
      ? addViaPinned(page, pinned, item, { slow, sofar })
      : addViaSearch(page, item, { searchUrl, slow, sofar, ours })));
  };

  try {
    for (let i = 0; i < total; i++) {
      const item = basket.items[i];
      const tag = `${i + 1}/${total} ${item.name}`;
      control.setLabel(`Food planner is adding ${i + 1} of ${total}: ${item.name}`);
      try {
        const got = await addItem(item);
        if (got) {
          ours.add(got.id);
          log(`✓ ${tag} -> ${got.title} x${got.packs}${got.size ? ` (${got.size}, ${got.price == null ? 'no price' : '£' + got.price.toFixed(2)})` : ''}${got.note ? ` - ${got.note}` : ''}`);
          result.added.push({ name: item.name, product: got.title, packs: got.packs, wanted: got.wanted, ...(got.note ? { note: got.note } : {}), ...(got.cheaper ? { cheaper: got.cheaper, swap: got.swap } : {}) });
        } else {
          log(`✗ Not found: ${tag}`);
          result.notFound.push(item.name);
        }
      } catch (e) {
        if (!context.pages().length) throw new Error('The Ocado window was closed');
        const why = e.message.split('\n')[0];
        log(`✗ Failed: ${tag} (${why})`);
        result.failed.push({ name: item.name, error: why });
      }
      try { onProgress?.(i + 1, total); } catch {}
      await rest();
    }
    await control.gate({ onPause });
    return result;
  } finally {
    control.setLabel('');
    control.resume();
  }
}

/**
 * Swaps the entries of `result.added` at these positions for their cheaper alternatives, and
 * updates `result` to match. Adds result.swapped and result.notSwapped.
 */
export async function swapItems(context, result, keys, { control, slow = false, onPause, log = console.log, ...opts }) {
  const { run, rest } = await startSession(context, { control, slow, onPause, log, ...opts });
  result.swapped = [];
  result.notSwapped = [];
  const jobs = [...new Set(keys)].map(k => result.added[k]).filter(a => a?.swap);
  try {
    for (const [i, a] of jobs.entries()) {
      control.setLabel(`Food planner is swapping ${i + 1} of ${jobs.length}: ${a.name}`);
      const state = {};
      let why;
      try {
        why = await run(a.name, (page, sofar) => { if (sofar) state.sofar = sofar; return swapProduct(page, a.swap, { slow, state }); });
      } catch (e) {
        if (!context.pages().length) throw new Error('The Ocado window was closed');
        why = e.message.split('\n')[0] + (state.added ? '. Both may be in your trolley, so please check' : '');
      }
      if (why) {
        log(`✗ Not swapped: ${a.name} (${why})`);
        result.notSwapped.push(`${a.name}: ${why}`);
      } else {
        log(`✓ Swapped: ${a.name} -> ${a.cheaper.title} x${a.cheaper.packs}`);
        result.swapped.push(`${a.name}: now ${a.cheaper.packs > 1 ? `${a.cheaper.packs} x ` : ''}${a.cheaper.title}, £${a.cheaper.saving.toFixed(2)} less`);
        Object.assign(a, { product: a.cheaper.title, packs: a.cheaper.packs, wanted: a.cheaper.packs });
        delete a.note;
      }
      // Either way this choice has been dealt with.
      delete a.cheaper; delete a.swap;
      await rest();
    }
    return result;
  } finally {
    control.setLabel('');
    control.resume();
  }
}
