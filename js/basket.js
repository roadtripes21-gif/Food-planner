// Turn a shopping list into a basket for the Ocado helper, and send it.

export const OCADO_SEARCH = 'https://www.ocado.com/search?q=';

export function ocadoSearchUrl(term) {
  return OCADO_SEARCH + encodeURIComponent(term);
}

export function basketFromList(list, week) {
  return {
    version: 1,
    app: 'food-planner',
    week,
    created: new Date().toISOString(),
    items: list.items.map(i => ({
      name: i.name.slice(0, 200),
      search: (i.search || i.name).slice(0, 200),
      packs: Math.min(20, Math.max(1, Math.round(i.packs || 1))),
      amount: i.display || '',
      recipes: i.recipes.slice(0, 10),
    })),
  };
}

function toB64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// "FP1." + base64url(deflate-raw(JSON))
export async function encodeBasket(basket) {
  const json = new TextEncoder().encode(JSON.stringify(basket));
  if (typeof CompressionStream === 'undefined') throw new Error('This browser cannot make basket codes. Use "Download basket file" instead.');
  const stream = new Blob([json]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  const buf = new Uint8Array(await new Response(stream).arrayBuffer());
  return 'FP1.' + toB64Url(buf);
}

export async function pingHelper(base) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 1500);
  try {
    const r = await fetch(base.replace(/\/$/, '') + '/ping', { signal: ctrl.signal });
    const j = await r.json();
    return j && j.ok === true;
  } catch { return false; }
  finally { clearTimeout(t); }
}

export async function sendToHelper(base, basket) {
  const r = await fetch(base.replace(/\/$/, '') + '/basket', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(basket),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Helper replied ${r.status}`);
  return j;
}

export function listAsText(list, title) {
  const lines = [title, ''];
  let aisle = '';
  for (const i of list.items) {
    if (i.aisle !== aisle) { aisle = i.aisle; lines.push('', aisle.toUpperCase()); }
    lines.push(`☐ ${i.name}${i.display ? ' — ' + i.display : ''}${i.packs > 1 ? ` (${i.packs} packs)` : ''}`);
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n');
}
