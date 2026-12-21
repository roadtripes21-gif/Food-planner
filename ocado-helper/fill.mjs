// Works through a basket one item at a time, stopping whenever you or Ocado need it to.
import { addViaPinned, addViaSearch, ensureLoggedIn, openPrompt, LoggedOut, NeedsYou } from './ocado.mjs';

const ITEM_TIMEOUT_MS = 45000;
const MAX_PROMPTS_PER_ITEM = 5;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function withTimeout(p, ms, label) {
  let t;
  return Promise.race([p, new Promise((_, rej) => { t = setTimeout(() => rej(new Error('Timed out: ' + label)), ms); })]).finally(() => clearTimeout(t));
}

export async function fillTrolley(context, basket, { control, baseUrl, searchUrl, products = {}, slow = false, gapMs = [1000, 2000], onProgress, onLogin, onPause, log = console.log }) {
  const login = p => ensureLoggedIn(p, { baseUrl, onLogin, log });
  // The page to work in. You may have closed tabs while we were stopped.
  const usablePage = page => {
    if (!page.isClosed()) return page;
    const open = context.pages();
    if (!open.length) throw new Error('The Ocado window was closed');
    return open[open.length - 1];
  };

  let page = await login(context.pages()[0] || await context.newPage());
  const result = { added: [], notFound: [], failed: [] };
  const total = basket.items.length;

  const addItem = async item => {
    const pinned = products[item.search.toLowerCase()] || products[item.name.toLowerCase()];
    let sofar;
    for (let prompts = 0; ; prompts++) {
      await control.gate({ onPause });
      page = usablePage(page);
      try {
        return await withTimeout(pinned
          ? addViaPinned(page, pinned, item, { slow, sofar })
          : addViaSearch(page, item, { searchUrl, slow, sofar }), ITEM_TIMEOUT_MS, item.name);
      } catch (e) {
        if (!(e instanceof NeedsYou || e instanceof LoggedOut)) throw e;
        if (prompts >= MAX_PROMPTS_PER_ITEM) throw new Error(`Ocado kept asking: ${e.message}`);
        if (e instanceof LoggedOut) { page = await login(page); continue; }
        sofar = e.sofar || sofar;
        control.pause(e.message);
      }
    }
  };

  try {
    for (let i = 0; i < total; i++) {
      const item = basket.items[i];
      const tag = `${i + 1}/${total} ${item.name}`;
      control.setLabel(`Food planner is adding ${i + 1} of ${total}: ${item.name}`);
      try {
        const got = await addItem(item);
        if (got) {
          log(`✓ ${tag} -> ${got.title} x${got.packs}${got.size ? ` (${got.size}, ${got.price == null ? 'no price' : '£' + got.price.toFixed(2)})` : ''}${got.packs < got.wanted ? ` - Ocado would not allow all ${got.wanted}` : ''}${got.note ? ` - ${got.note}` : ''}`);
          result.added.push({ name: item.name, product: got.title, packs: got.packs, wanted: got.wanted, ...(got.note ? { note: got.note } : {}) });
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
      await sleep((gapMs[0] + Math.random() * (gapMs[1] - gapMs[0])) * (slow ? 2 : 1));
      // Something may have popped up after the item went in: don't move the page on underneath it.
      const prompt = page.isClosed() ? null : await openPrompt(page);
      if (prompt) control.pause(prompt);
    }
    await control.gate({ onPause });
    return result;
  } finally {
    control.setLabel('');
    control.resume();
  }
}
